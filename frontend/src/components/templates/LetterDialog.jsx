import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import apiClient from '@/api/client';
import { getActiveCompanyId } from '@/lib/companyContext';
import { useModules } from '@/lib/useModules';
import { useRole } from '@/lib/useRole';
import { adToBs } from '@/lib/nepaliDate';
import { letterHtml, printLetter } from '@/lib/printQuotation';
import { DEFAULT_PRINT_DESIGN } from '@easy-books/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';

const nepalToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());
const EMPTY = () => ({ refNo: '', dateAd: nepalToday(), to: '', address: '', subject: '', body: '', signerName: '', signerTitle: '' });

// The company letterhead + print design (Templates → Invoice design), for
// letters and forms. Shared by LetterDialog and the Forms printout.
export function useLetterhead(enabled = true) {
  const companyId = getActiveCompanyId();
  const [letterhead, setLetterhead] = useState({ company: {}, design: { ...DEFAULT_PRINT_DESIGN } });
  useEffect(() => {
    if (!enabled || !companyId) return;
    Promise.all([
      apiClient.get(`/api/v1/companies/${companyId}`).then(r => r.data || {}).catch(() => ({})),
      apiClient.get(`/api/v1/companies/${companyId}/print-design`).then(r => r.data).catch(() => ({ ...DEFAULT_PRINT_DESIGN })),
    ]).then(([c, design]) => setLetterhead({
      company: { name: c.name, address: c.address, phone: c.phone, email: c.email, panVat: c.panVat, logoUrl: c.logoUrl },
      design,
    }));
  }, [enabled, companyId]);
  return letterhead;
}

export const letterLabels = (t) => ({
  ref: t('letters.refNo', { defaultValue: 'Ref. No.' }),
  date: t('letters.date', { defaultValue: 'Date' }),
  to: t('letters.to', { defaultValue: 'To' }),
  subject: t('letters.subject', { defaultValue: 'Subject' }),
});

// A saved letter (Memo → Letters) back into letter form.
export const letterFromMemo = (m) => ({
  refNo: m.linkedReference ?? m.linked_reference ?? '', dateAd: String(m.dateAd ?? m.date_ad ?? '').slice(0, 10),
  to: m.clientName ?? m.client_name ?? '', address: m.clientAddress ?? m.client_address ?? '',
  subject: m.title ?? '', body: m.content ?? '', signerName: m.assignedTo ?? m.assigned_to ?? '', signerTitle: m.docType ?? m.doc_type ?? '',
});

// Templates → Letter Head: write a letter on the company letterhead, see it
// as it will print, and keep a copy in Memo → Letters (Standard plan and up;
// on Basic it just prints).
export default function LetterDialog({ open, onClose }) {
  const { t } = useTranslation();
  const companyId = getActiveCompanyId();
  const { has } = useModules();
  const { canCreate } = useRole();
  const canSave = has('COMMUNICATION_MEMO') && canCreate;
  const { company, design } = useLetterhead(open);
  const [letter, setLetter] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) setLetter(EMPTY()); }, [open]);
  const set = (k, v) => setLetter(l => ({ ...l, [k]: v }));

  const preview = useMemo(() => letterHtml({ ...letter, company, design }, letterLabels(t)), [letter, company, design, t]);
  const ready = letter.body.trim().length > 0;

  async function saveAndPrint() {
    const win = window.open('', '_blank'); // opened on the click: not blocked
    setSaving(true);
    try {
      await apiClient.post('/api/v1/memos', {
        companyId, category: 'letter', dateAd: letter.dateAd, dateBs: adToBs(letter.dateAd).formatted,
        title: letter.subject || t('letters.untitled', { defaultValue: 'Letter' }), content: letter.body,
        clientName: letter.to || undefined, clientAddress: letter.address || undefined, linkedReference: letter.refNo || undefined,
        assignedTo: letter.signerName || undefined, docType: letter.signerTitle || undefined,
      }, { params: { companyId } });
      printLetter({ ...letter, company, design }, letterLabels(t), { win });
      toast.success(t('letters.saved', { defaultValue: 'Letter saved in Memo → Letters' }));
      onClose();
    } catch (err) {
      win?.close();
      toast.error(err?.response?.data?.message || t('letters.saveFailed', { defaultValue: 'Could not save the letter' }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-6xl max-h-[92vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle>{t('letters.title', { defaultValue: 'Letter on your letterhead' })}</DialogTitle>
          <p className="text-xs text-muted-foreground">
            {canSave
              ? t('letters.hintSaved', { defaultValue: 'Uses your print design (Templates → Invoice). A copy is kept in Memo → Letters.' })
              : t('letters.hintPrintOnly', { defaultValue: 'Uses your print design (Templates → Invoice). Keeping copies in Memo comes with the Standard plan.' })}
          </p>
        </DialogHeader>
        <div className="grid flex-1 min-h-0 gap-4 md:grid-cols-[340px_1fr]">
          <div className="space-y-2.5 overflow-y-auto pr-1">
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">{t('letters.refNo', { defaultValue: 'Ref. No.' })}</Label>
                <Input value={letter.refNo} maxLength={60} onChange={e => set('refNo', e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{t('letters.date', { defaultValue: 'Date' })}</Label>
                <Input type="date" value={letter.dateAd} onChange={e => set('dateAd', e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{t('letters.to', { defaultValue: 'To' })}</Label>
              <Input value={letter.to} maxLength={150} placeholder={t('letters.toPlaceholder', { defaultValue: 'e.g. The Manager, Nabil Bank' })} onChange={e => set('to', e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{t('letters.address', { defaultValue: 'Address' })}</Label>
              <Textarea rows={2} maxLength={300} value={letter.address} onChange={e => set('address', e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{t('letters.subject', { defaultValue: 'Subject' })}</Label>
              <Input value={letter.subject} maxLength={200} onChange={e => set('subject', e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{t('letters.body', { defaultValue: 'Letter' })}</Label>
              <Textarea rows={9} maxLength={8000} value={letter.body} onChange={e => set('body', e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">{t('letters.signerName', { defaultValue: 'Signed by' })}</Label>
                <Input value={letter.signerName} maxLength={80} onChange={e => set('signerName', e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{t('letters.signerTitle', { defaultValue: 'Designation' })}</Label>
                <Input value={letter.signerTitle} maxLength={80} onChange={e => set('signerTitle', e.target.value)} />
              </div>
            </div>
          </div>
          <div className="min-h-[420px] overflow-hidden rounded-lg border bg-white">
            <iframe title={t('templates.preview', { defaultValue: 'Preview' })} srcDoc={preview} sandbox="" className="h-full w-full" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('templates.close', { defaultValue: 'Close' })}</Button>
          {canSave ? (
            <Button disabled={!ready || saving} onClick={saveAndPrint}>
              {saving ? t('templates.saving', { defaultValue: 'Saving…' }) : t('letters.saveAndPrint', { defaultValue: 'Save & Print' })}
            </Button>
          ) : (
            <Button disabled={!ready} onClick={() => printLetter({ ...letter, company, design }, letterLabels(t))}>
              {t('letters.print', { defaultValue: 'Print' })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
