import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { LifeBuoy, AlertTriangle, ShieldOff, Send } from 'lucide-react';
import { supportApi } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { accessState, confirmNameMatches, reasonOk, shortTime, MIN_REASON, lastReason, rememberReason, emergencyChoiceShown } from '@/lib/supportAccess';
import { setActiveCompanyId } from '@/lib/companyContext';

// GeoInfosys (SUPER_ADMIN): open a client's data in support mode. With the
// client's permission: a reason, up to 4 hours. Without it: emergency only —
// reason + the company name typed, 2 hours, the client is told at once.
export default function OpenClientDialog({ company, defaultReason = '', onClose }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [emergency, setEmergency] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (company) { setReason(defaultReason || lastReason(company.id)); setEmergency(false); setConfirmName(''); setBusy(false); }
  }, [company, defaultReason]);

  if (!company) return null;
  const state = accessState(company);
  const needsEmergency = !state.on;
  const useEmergency = needsEmergency || emergency;
  const canOpen = reasonOk(reason) && (!useEmergency || confirmNameMatches(confirmName, company.name));
  const levelLabel = state.level === 'FULL'
    ? t('support.levelFull', { defaultValue: 'View and fix' })
    : t('support.levelView', { defaultValue: 'View only' });

  async function open(e) {
    e.preventDefault();
    if (!canOpen) return;
    setBusy(true);
    try {
      await supportApi.start({ companyId: company.id, reason: reason.trim(), ...(useEmergency ? { emergency: true, confirmName } : {}) });
      rememberReason(company.id, reason);
      setActiveCompanyId(company.id);
      window.location.href = '/';
    } catch (err) {
      toast.error(err?.response?.data?.message || t('support.openFailed', { defaultValue: 'Could not open this client' }));
      setBusy(false);
    }
  }

  // Access is off: ask the client to allow it (they get a notification and an email).
  async function ask() {
    if (!reasonOk(reason)) return;
    setBusy(true);
    try {
      await supportApi.request({ companyId: company.id, reason: reason.trim() });
      rememberReason(company.id, reason);
      toast.success(t('support.askSent', { defaultValue: 'Request sent. The client gets a notification and an email, and allows it in Settings → Security.' }));
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('support.askFailed', { defaultValue: 'Could not send the request' }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!company} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {useEmergency ? <AlertTriangle className="w-4 h-4 text-red-600" /> : <LifeBuoy className="w-4 h-4" />}
            {useEmergency
              ? t('support.emergencyTitle', { defaultValue: 'Emergency access: {{name}}', name: company.name })
              : t('support.openTitle', { defaultValue: 'Open {{name}} in support mode', name: company.name })}
          </DialogTitle>
          <DialogDescription>
            {state.on
              ? t('support.clientAllowed', {
                defaultValue: 'The client allowed {{level}} access {{until}}. Your session lasts up to 4 hours. The client is told and sees every page you open.',
                level: levelLabel.toLowerCase(),
                until: state.until ? t('support.until', { defaultValue: 'until {{time}}', time: shortTime(state.until) }) : t('support.untilOffLower', { defaultValue: 'until you turn it off' }),
              })
              : t('support.clientNotAllowed', { defaultValue: 'This client has not allowed support access. Ask them to allow it in Settings → Security. Use emergency access only if the app is down or data needs urgent repair and they cannot be reached.' })}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={open}>
          {needsEmergency && (
            <div className="flex items-start gap-2 rounded-md bg-muted/60 p-2.5 text-xs">
              <ShieldOff className="w-4 h-4 shrink-0 mt-0.5" />
              {t('support.emergencyWarn', { defaultValue: 'Emergency access lasts 2 hours, allows changes, and the client gets a notification and an email straight away.' })}
            </div>
          )}
          <div>
            <Label>{t('support.reason', { defaultValue: 'Reason (the client sees this)' })} *</Label>
            <textarea className="w-full min-h-[70px] rounded-md border border-input bg-transparent px-3 py-2 text-sm" maxLength={500}
              value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
              placeholder={t('support.reasonPlaceholder', { defaultValue: 'e.g. Trial balance not matching, call on 20 Dec' })} />
            {reason && !reasonOk(reason) && (
              <p className="text-xs text-muted-foreground mt-1">{t('support.reasonShort', { defaultValue: 'At least {{n}} characters.', n: MIN_REASON })}</p>
            )}
          </div>
          {emergencyChoiceShown(state) && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
              <input type="checkbox" checked={emergency} onChange={(e) => setEmergency(e.target.checked)} />
              {t('support.useEmergencyInstead', { defaultValue: 'Emergency (needs changes but the client allowed view only)' })}
            </label>
          )}
          {useEmergency && (
            <div>
              <Label>{t('support.typeName', { defaultValue: 'Type the company name to confirm' })} *</Label>
              <Input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} placeholder={company.name} autoComplete="off" />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{t('sales.cancel', { defaultValue: 'Cancel' })}</Button>
            {needsEmergency && (
              <Button type="button" variant="outline" onClick={ask} disabled={!reasonOk(reason) || busy} className="gap-1.5">
                <Send className="w-3.5 h-3.5" />{t('support.askClient', { defaultValue: 'Ask the client' })}
              </Button>
            )}
            <Button type="submit" disabled={!canOpen || busy} className={useEmergency ? 'bg-red-600 hover:bg-red-700' : ''}>
              {useEmergency ? t('support.openEmergency', { defaultValue: 'Open (emergency)' }) : t('support.open', { defaultValue: 'Open client' })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
