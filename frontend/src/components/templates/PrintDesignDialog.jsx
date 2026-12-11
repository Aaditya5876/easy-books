import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import apiClient from '@/api/client';
import { getActiveCompanyId } from '@/lib/companyContext';
import { useRole } from '@/lib/useRole';
import { invoiceHtml, quotationHtml } from '@/lib/printQuotation';
import { invoiceLabels } from '@/lib/printLabels';
import { DEFAULT_PRINT_DESIGN } from '@easy-books/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { nepalToday } from '@/lib/nepalToday';

// Templates → Invoice / Quotation: how the company's printed bills and
// quotations LOOK. The contents always come from saved Sales / Quotations —
// this page never makes a bill. The preview uses sample items with the real
// letterhead, so what you see is what the customer gets.
const SAMPLE_ITEMS = [
  { description: 'Basmati rice', quantity: 20, unit: 'kg', unitPrice: 180, discountPercent: 0, lineTotal: 3600 },
  { description: 'Sunflower oil', quantity: 5, unit: 'ltr', unitPrice: 320, discountPercent: 5, lineTotal: 1520 },
];

export default function PrintDesignDialog({ kind, onClose }) {
  const { t } = useTranslation();
  const { isAdmin } = useRole();
  const companyId = getActiveCompanyId();
  const [design, setDesign] = useState(null);
  const [company, setCompany] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!kind || !companyId) return;
    apiClient.get(`/api/v1/companies/${companyId}/print-design`).then(r => setDesign(r.data)).catch(() => setDesign({ ...DEFAULT_PRINT_DESIGN }));
    apiClient.get(`/api/v1/companies/${companyId}`).then(r => setCompany(r.data || {})).catch(() => setCompany({}));
  }, [kind, companyId]);

  const set = (k, v) => setDesign(d => ({ ...d, [k]: v }));

  const preview = useMemo(() => {
    if (!design) return '';
    const letterhead = { name: company.name, address: company.address, phone: company.phone, email: company.email, panVat: company.panVat, logoUrl: company.logoUrl };
    const today = nepalToday();
    const base = {
      company: letterhead, design, isVat: true, items: SAMPLE_ITEMS, dateAd: today,
      clientName: 'Hotel Annapurna', clientAddress: 'Baglung', clientContact: '9841234567', clientPanVat: '600000001',
      subtotal: 5200, discountTotal: 80, laborCharges: 0, vatAmount: 665.6, totalAmount: 5785.6,
    };
    return kind === 'invoice'
      ? invoiceHtml({ ...base, invoiceNumber: 'INV/2083-84/0001', paidAmount: 2000 }, invoiceLabels(t))
      : quotationHtml({ ...base, quotationNumber: 'QT/2083-84/0001', validUntil: today }, {
        quotationTitle: t('quotations.printTitle', { defaultValue: 'QUOTATION' }),
        quotationNumber: t('quotations.printNumber', { defaultValue: 'Quotation #' }),
        quotationFooter: t('quotations.printFooter', { defaultValue: 'Prices are valid until the date above. This is a quotation, not a bill.' }),
        ...invoiceLabels(t),
      });
  }, [design, company, kind, t]);

  async function save() {
    setSaving(true);
    try {
      const { data } = await apiClient.put(`/api/v1/companies/${companyId}/print-design`, design);
      setDesign(data);
      toast.success(t('templates.designSaved', { defaultValue: 'Print design saved — every invoice and quotation prints this way now.' }));
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('templates.designFailed', { defaultValue: 'Could not save the design' }));
    } finally {
      setSaving(false);
    }
  }

  const termsKey = kind === 'invoice' ? 'invoiceTerms' : 'quotationTerms';
  return (
    <Dialog open={!!kind} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-6xl max-h-[92vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle>
            {kind === 'invoice'
              ? t('templates.invoiceDesign', { defaultValue: 'Invoice design' })
              : t('templates.quotationDesign', { defaultValue: 'Quotation design' })}
          </DialogTitle>
          <p className="text-xs text-muted-foreground">
            {t('templates.designHint', { defaultValue: 'This sets how printed bills and quotations look. The items always come from Sales and Quotations. PAN, number, date and VAT always print.' })}
          </p>
        </DialogHeader>
        {!design ? (
          <p className="p-6 text-sm text-muted-foreground">{t('common.loading', { defaultValue: 'Loading…' })}</p>
        ) : (
          <div className="grid flex-1 min-h-0 gap-4 md:grid-cols-[320px_1fr]">
            <fieldset disabled={!isAdmin} className="space-y-3 overflow-y-auto pr-1">
              {!isAdmin && (
                <p className="rounded-md bg-muted px-2 py-1.5 text-xs text-muted-foreground">{t('templates.adminOnly', { defaultValue: 'Only an admin can change the design.' })}</p>
              )}
              <div className="flex items-center gap-2">
                <Label className="text-xs w-24">{t('templates.colour', { defaultValue: 'Colour' })}</Label>
                <input type="color" value={design.accentColor} onChange={e => set('accentColor', e.target.value)} className="h-8 w-12 cursor-pointer rounded border" />
                <span className="text-xs font-mono text-muted-foreground">{design.accentColor}</span>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={design.showLogo} onCheckedChange={v => set('showLogo', v === true)} />
                {t('templates.showLogo', { defaultValue: 'Show the company logo' })}
              </label>
              <div className="space-y-1">
                <Label className="text-xs">{t('templates.headerNote', { defaultValue: 'Line under the company name' })}</Label>
                <Input maxLength={200} placeholder={t('templates.headerNotePlaceholder', { defaultValue: 'e.g. Authorised dealer of …' })} value={design.headerNote} onChange={e => set('headerNote', e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{kind === 'invoice' ? t('templates.invoiceTerms', { defaultValue: 'Terms on invoices' }) : t('templates.quotationTerms', { defaultValue: 'Terms on quotations' })}</Label>
                <Textarea rows={4} maxLength={1000} placeholder={kind === 'invoice'
                  ? t('templates.invoiceTermsPlaceholder', { defaultValue: 'e.g. Goods once sold are not returned. Payment within 30 days.' })
                  : t('templates.quotationTermsPlaceholder', { defaultValue: 'e.g. Delivery in 7 days. 50% advance.' })}
                  value={design[termsKey]} onChange={e => set(termsKey, e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{t('templates.bankDetails', { defaultValue: 'Payment details (bank, eSewa…)' })}</Label>
                <Textarea rows={3} maxLength={500} placeholder={t('templates.bankDetailsPlaceholder', { defaultValue: 'e.g. Nabil Bank, A/c 0010…, JBL Traders' })} value={design.bankDetails} onChange={e => set('bankDetails', e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{t('templates.footerNote', { defaultValue: 'Footer' })}</Label>
                <Input maxLength={300} placeholder={t('templates.footerNotePlaceholder', { defaultValue: 'e.g. Thank you for your business!' })} value={design.footerNote} onChange={e => set('footerNote', e.target.value)} />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={design.showSignature} onCheckedChange={v => set('showSignature', v === true)} />
                {t('templates.showSignature', { defaultValue: 'Signature line' })}
              </label>
              {design.showSignature && (
                <Input maxLength={60} value={design.signatureLabel} onChange={e => set('signatureLabel', e.target.value)} />
              )}
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={design.showDiscountColumn} onCheckedChange={v => set('showDiscountColumn', v === true)} />
                {t('templates.showDiscount', { defaultValue: 'Discount column (when a line has a discount)' })}
              </label>
              <p className="text-[11px] text-muted-foreground">{t('templates.sharedDesign', { defaultValue: 'Colour, logo, payment details, footer and signature are shared by invoices and quotations.' })}</p>
            </fieldset>
            <div className="min-h-[420px] overflow-hidden rounded-lg border bg-white">
              <iframe title={t('templates.preview', { defaultValue: 'Preview' })} srcDoc={preview} sandbox="" className="h-full w-full" />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('templates.close', { defaultValue: 'Close' })}</Button>
          {isAdmin && (
            <Button disabled={!design || saving} onClick={save}>
              {saving ? t('templates.saving', { defaultValue: 'Saving…' }) : t('templates.saveDesign', { defaultValue: 'Save design' })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
