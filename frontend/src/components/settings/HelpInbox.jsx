import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LifeBuoy, Check, ExternalLink, Paperclip, CheckCircle2 } from 'lucide-react';
import { supportApi } from '@/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { fileUrl } from '@/lib/fileUrl';
import { helpReason, shortTime } from '@/lib/supportAccess';

// GeoInfosys (SUPER_ADMIN), Settings → Clients: help requests from every
// client. Accept = the client's permission: view and fix opens at once.
// Mark solved = access turns off and the client is told.
export default function HelpInbox({ companies = [], onOpenClient, onChanged, onLoaded }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [busyId, setBusyId] = useState(null);
  const [solving, setSolving] = useState(null);
  const [note, setNote] = useState('');

  const q = useQuery({
    queryKey: ['support-help-open'],
    queryFn: () => supportApi.openHelp().then((r) => r.data),
    refetchInterval: 60_000,
  });
  const list = q.data || [];
  useEffect(() => { onLoaded?.(list); }, [q.data]);

  const companyFor = (h, extra = {}) => ({ ...(companies.find((c) => c.id === h.companyId) || { id: h.companyId, name: h.companyName }), ...extra });

  async function accept(h) {
    setBusyId(h.id);
    try {
      const { data } = await supportApi.acceptHelp(h.id);
      qc.invalidateQueries({ queryKey: ['support-help-open'] });
      onChanged?.();
      toast.success(t('help.accepted', { defaultValue: 'Accepted. You can view and fix {{name}} now.', name: h.companyName }));
      onOpenClient(companyFor(h, { supportAccess: data.supportAccess, supportAccessUntil: data.supportAccessUntil }), helpReason(h));
    } catch (err) {
      toast.error(err?.response?.data?.message || t('help.acceptFailed', { defaultValue: 'Could not accept' }));
      qc.invalidateQueries({ queryKey: ['support-help-open'] });
    } finally {
      setBusyId(null);
    }
  }

  async function solve() {
    if (!solving) return;
    setBusyId(solving.id);
    try {
      await supportApi.solveHelp(solving.id, note.trim() || undefined);
      qc.invalidateQueries({ queryKey: ['support-help-open'] });
      onChanged?.();
      toast.success(t('help.solvedToast', { defaultValue: 'Marked solved. Support access to {{name}} is off and the client is told.', name: solving.companyName }));
      setSolving(null);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('help.solveFailed', { defaultValue: 'Could not mark it solved' }));
    } finally {
      setBusyId(null);
    }
  }

  if (!list.length) return null;

  return (
    <div className="rounded-xl border-2 border-sky-300 bg-sky-50/60 dark:bg-sky-950/20 p-4 space-y-3" data-testid="help-inbox">
      <h3 className="font-semibold flex items-center gap-2">
        <LifeBuoy className="w-4 h-4" />{t('help.inboxTitle', { defaultValue: 'Help requests ({{n}})', n: list.length })}
      </h3>
      <ul className="space-y-2">
        {list.map((h) => (
          <li key={h.id} className="rounded-lg border bg-card p-3 space-y-1.5" data-testid="help-item">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="font-semibold">{h.companyName}</span>
              <span className="text-muted-foreground">{h.requestedByName} · {shortTime(h.createdAt)}</span>
              <span className={h.status === 'OPEN' ? 'text-amber-700 font-medium' : 'text-sky-700 font-medium'}>
                {h.status === 'OPEN'
                  ? t('help.stNew', { defaultValue: 'New · {{d}} if accepted', d: h.duration === '7d' ? t('support.dur7d', { defaultValue: '7 days' }) : t('support.dur24h', { defaultValue: '24 hours' }) })
                  : t('help.stHelping', { defaultValue: '{{who}} is helping', who: h.acceptedByName || 'GeoInfosys' })}
              </span>
            </div>
            <p className="text-sm">{h.problem}</p>
            {h.files?.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {h.files.map((f, i) => (
                  <a key={f} href={fileUrl(f)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                    <Paperclip className="w-3 h-3" />{t('help.screenshotN', { defaultValue: 'Screenshot {{n}}', n: i + 1 })}
                  </a>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              {h.status === 'OPEN' ? (
                <Button size="sm" onClick={() => accept(h)} disabled={busyId === h.id}>
                  <Check className="w-3.5 h-3.5 mr-1" />{t('help.acceptOpen', { defaultValue: 'Accept and open' })}
                </Button>
              ) : (
                <>
                  <Button size="sm" variant="outline" onClick={() => onOpenClient(companyFor(h), helpReason(h))}>
                    <ExternalLink className="w-3.5 h-3.5 mr-1" />{t('support.open', { defaultValue: 'Open client' })}
                  </Button>
                  <Button size="sm" onClick={() => { setNote(''); setSolving(h); }} disabled={busyId === h.id}>
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" />{t('help.markSolved', { defaultValue: 'Mark solved' })}
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>

      <Dialog open={!!solving} onOpenChange={(o) => { if (!o && !busyId) setSolving(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('help.solveTitle', { defaultValue: 'Mark solved: {{name}}', name: solving?.companyName })}</DialogTitle>
            <DialogDescription>{t('help.solveExplain', { defaultValue: 'Support access to this client turns off and they are told. Say what you did (they see it).' })}</DialogDescription>
          </DialogHeader>
          <textarea className="w-full min-h-[80px] rounded-md border border-input bg-transparent px-3 py-2 text-sm" maxLength={500}
            value={note} onChange={(e) => setNote(e.target.value)} autoFocus
            placeholder={t('help.notePlaceholder', { defaultValue: 'e.g. Corrected the wrong purchase entry of 12 Dec' })} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setSolving(null)} disabled={!!busyId}>{t('sales.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button onClick={solve} disabled={!!busyId}>{t('help.markSolved', { defaultValue: 'Mark solved' })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
