import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { LifeBuoy, AlertTriangle, LogOut, CheckCircle2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { supportApi } from '@/api';
import { Button } from '@/components/ui/button';
import { useRole } from '@/lib/useRole';
import { getActiveCompanyId, clearActiveCompany } from '@/lib/companyContext';
import { SUPPORT_REQUIRED_EVENT, shortTime } from '@/lib/supportAccess';

// GeoInfosys inside a client's data: always shows which client, why, the
// access level and when it ends, with End. When the session is gone (ended,
// time up, the client turned access off) the user is taken back to Clients.
export default function SupportModeBanner() {
  const { t } = useTranslation();
  const { isSuperAdmin } = useRole();
  const [session, setSession] = useState(null);
  // The client's help request GeoInfosys is working on (Mark solved here).
  const [help, setHelp] = useState(null);
  const [solving, setSolving] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const companyId = isSuperAdmin ? getActiveCompanyId() : null;

  const leave = useCallback((message) => {
    clearActiveCompany();
    if (message) toast.info(message);
    window.location.href = '/settings';
  }, []);

  const check = useCallback(async () => {
    if (!companyId) return;
    try {
      const { data } = await supportApi.current(companyId);
      if (data?.id) {
        setSession(data);
        supportApi.openHelp()
          .then((r) => setHelp((r.data || []).find((h) => h.companyId === companyId && h.status === 'IN_PROGRESS') || null))
          .catch(() => {});
      } else leave(t('support.sessionGone', { defaultValue: 'Support session ended. Client data is closed again.' }));
    } catch { /* offline: keep the banner */ }
  }, [companyId, leave, t]);

  useEffect(() => {
    if (!companyId) return undefined;
    check();
    const id = setInterval(check, 60_000);
    const onRequired = () => leave(t('support.sessionGone', { defaultValue: 'Support session ended. Client data is closed again.' }));
    window.addEventListener(SUPPORT_REQUIRED_EVENT, onRequired);
    return () => { clearInterval(id); window.removeEventListener(SUPPORT_REQUIRED_EVENT, onRequired); };
  }, [companyId, check, leave, t]);

  if (!companyId || !session) return null;
  const emergency = session.kind === 'EMERGENCY';

  async function solve() {
    setBusy(true);
    try {
      await supportApi.solveHelp(help.id, note.trim() || undefined);
      leave(t('help.solvedLeave', { defaultValue: 'Marked solved. Support access is off and the client is told.' }));
    } catch (err) {
      toast.error(err?.response?.data?.message || t('help.solveFailed', { defaultValue: 'Could not mark it solved' }));
      setBusy(false);
    }
  }

  async function end() {
    try { await supportApi.end(session.id); } catch { /* already over */ }
    leave(t('support.sessionEnded', { defaultValue: 'Support session ended.' }));
  }

  return (
    <div className={`px-4 lg:px-6 py-2 border-b flex flex-wrap items-center gap-x-3 gap-y-1 text-sm ${emergency ? 'bg-red-50 border-red-200 text-red-900' : 'bg-violet-50 border-violet-200 text-violet-900'}`}
      role="status" data-testid="support-banner">
      {emergency ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <LifeBuoy className="w-4 h-4 shrink-0" />}
      <span className="font-semibold">
        {emergency
          ? t('support.bannerEmergency', { defaultValue: 'Emergency access: {{name}}', name: session.companyName })
          : t('support.bannerTitle', { defaultValue: 'Support mode: {{name}}', name: session.companyName })}
      </span>
      <span>
        {session.level === 'FULL' ? t('support.levelFull', { defaultValue: 'View and fix' }) : t('support.levelView', { defaultValue: 'View only' })}
        {' · '}{t('support.ends', { defaultValue: 'ends {{time}}', time: shortTime(session.expiresAt) })}
      </span>
      <span className="opacity-80 truncate max-w-md" title={session.reason}>{t('support.bannerReason', { defaultValue: 'Reason: {{r}}', r: session.reason })}</span>
      <span className="opacity-70 text-xs">{t('support.bannerRecorded', { defaultValue: 'Every page you open is recorded and shown to the client.' })}</span>
      {help && (
        <Button size="sm" className="ml-auto h-7" onClick={() => { setNote(''); setSolving(true); }} data-testid="banner-solve">
          <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />{t('help.markSolved', { defaultValue: 'Mark solved' })}
        </Button>
      )}
      <Button size="sm" variant="outline" className={`${help ? '' : 'ml-auto '}h-7`} onClick={end}>
        <LogOut className="w-3.5 h-3.5 mr-1.5" />{t('support.end', { defaultValue: 'End session' })}
      </Button>
      <Dialog open={solving} onOpenChange={(o) => { if (!o && !busy) setSolving(false); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('help.solveTitle', { defaultValue: 'Mark solved: {{name}}', name: session.companyName })}</DialogTitle>
            <DialogDescription>{help?.problem}</DialogDescription>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">{t('help.solveExplain', { defaultValue: 'Support access to this client turns off and they are told. Say what you did (they see it).' })}</p>
          <textarea className="w-full min-h-[80px] rounded-md border border-input bg-transparent px-3 py-2 text-sm text-foreground" maxLength={500}
            value={note} onChange={(e) => setNote(e.target.value)} autoFocus
            placeholder={t('help.notePlaceholder', { defaultValue: 'e.g. Corrected the wrong purchase entry of 12 Dec' })} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setSolving(false)} disabled={busy}>{t('sales.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button onClick={solve} disabled={busy}>{t('help.markSolved', { defaultValue: 'Mark solved' })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
