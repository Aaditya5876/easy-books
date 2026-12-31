import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LifeBuoy, AlertTriangle, Send, Clock, CheckCircle2, Loader2 } from 'lucide-react';
import { supportApi } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import {
  accessState, confirmNameMatches, reasonOk, shortTime, MIN_REASON, lastReason, rememberReason,
  emergencyChoiceShown, askLevels, REQUEST_DURATIONS, openClientView, QUICK_REASONS,
} from '@/lib/supportAccess';
import { setActiveCompanyId } from '@/lib/companyContext';

const selectCls = 'h-9 rounded-md border border-input bg-transparent px-2 text-sm';

// GeoInfosys (SUPER_ADMIN): open a client's data in support mode.
// What the client allows is read fresh from the server when this opens (the
// Clients list may be older), so a permission given a moment ago counts.
// - Access allowed: write the reason and open (up to 4 hours).
// - Not allowed (or view only and a fix is needed): ask the client — they
//   accept or reject in Settings → Security.
// - Emergency: reason + the company name typed, 2 hours, the client is told.
export default function OpenClientDialog({ company, defaultReason = '', onClose, onAccessChanged }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [emergency, setEmergency] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [busy, setBusy] = useState(false);
  const [askLevel, setAskLevel] = useState('VIEW');
  const [askDuration, setAskDuration] = useState('24h');
  const [showAsk, setShowAsk] = useState(false);

  // Live: undefined while loading, null if the check failed (then the list's copy).
  const live = useQuery({
    queryKey: ['support-client-access', company?.id],
    queryFn: () => supportApi.clientAccess(company.id).then((r) => r.data),
    enabled: !!company,
    staleTime: 0,
    gcTime: 0,
    retry: 1,
  });
  const liveData = live.isError ? null : live.data;
  const { checking, state, request: waiting } = openClientView(company ? liveData : undefined, company || {});
  const levels = askLevels(state);
  const canAsk = levels.length > 0;

  useEffect(() => {
    if (!company) return;
    setReason(defaultReason || lastReason(company.id));
    setEmergency(false); setConfirmName(''); setBusy(false); setShowAsk(false);
    setAskDuration('24h');
  }, [company, defaultReason]);

  // Ask for what isn't allowed yet (view only allowed → ask for view and fix).
  useEffect(() => { setAskLevel(askLevels(state)[0] || 'VIEW'); }, [state.on, state.level]); // eslint-disable-line react-hooks/exhaustive-deps

  // The list was out of date: let it reload.
  useEffect(() => {
    if (!company || !liveData) return;
    const listed = accessState(company);
    if (listed.level !== state.level || String(listed.until ?? '') !== String(state.until ?? '')) onAccessChanged?.();
  }, [liveData]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!company) return null;
  const canOpenNormally = state.on;
  const showEmergencyChoice = !checking && (!state.on || emergencyChoiceShown(state));
  const useEmergency = emergency;
  const canOpen = reasonOk(reason) && (useEmergency ? confirmNameMatches(confirmName, company.name) : canOpenNormally);
  const levelLabel = (l) => (l === 'FULL'
    ? t('support.levelFull', { defaultValue: 'View and fix' })
    : t('support.levelView', { defaultValue: 'View only' }));
  const durationLabel = (d) => (d === '7d'
    ? t('support.dur7d', { defaultValue: '7 days' })
    : t('support.dur24h', { defaultValue: '24 hours' }));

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

  // Ask the client: they accept or reject in Settings → Security.
  async function ask() {
    if (!reasonOk(reason)) return;
    setBusy(true);
    try {
      await supportApi.request({ companyId: company.id, reason: reason.trim(), level: askLevel, duration: askDuration });
      rememberReason(company.id, reason);
      qc.invalidateQueries({ queryKey: ['support-client-access', company.id] });
      toast.success(t('support.askSent', { defaultValue: 'Request sent. The client gets a notification and an email, and accepts or rejects it in Settings → Security.' }));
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
              : state.on || checking
                ? t('support.openTitleShort', { defaultValue: 'Open {{name}}', name: company.name })
                : t('support.askTitleFor', { defaultValue: 'Ask {{name}} for access', name: company.name })}
          </DialogTitle>
          {checking ? (
            <DialogDescription className="flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {t('support.checkingAccess', { defaultValue: 'Checking what the client allows right now…' })}
            </DialogDescription>
          ) : state.on ? (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1.5 rounded-md bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-sm font-medium text-emerald-800" data-testid="access-allowed">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {t('support.accessAllowedLine', {
                  defaultValue: 'Access allowed: {{level}} {{until}}',
                  level: levelLabel(state.level).toLowerCase(),
                  until: state.until ? t('support.until', { defaultValue: 'until {{time}}', time: shortTime(state.until) }) : t('support.untilOffLower', { defaultValue: 'until you turn it off' }),
                })}
              </p>
              <DialogDescription>
                {t('support.openExplain', { defaultValue: 'No request needed. Say why you are opening it, then click Open client. The visit lasts up to 4 hours and the client sees the reason and every page you open.' })}
              </DialogDescription>
            </div>
          ) : (
            <DialogDescription>
              {t('support.clientNotAllowedAsk', { defaultValue: 'This client has not allowed support access. Ask them below: they accept or reject it in their Settings → Security.' })}
            </DialogDescription>
          )}
        </DialogHeader>
        <form className="space-y-3" onSubmit={open}>
          <div>
            <Label>
              {state.on
                ? t('support.reasonWhyOpen', { defaultValue: 'Why are you opening it? (the client sees this)' })
                : t('support.reason', { defaultValue: 'Reason (the client sees this)' })} *
            </Label>
            <div className="flex flex-wrap gap-1.5 my-1.5" data-testid="quick-reasons">
              {QUICK_REASONS.map((q) => {
                const text = t(q.key, { defaultValue: q.text });
                return (
                  <button key={q.key} type="button" onClick={() => setReason(text)}
                    className={`rounded-full border px-2.5 py-0.5 text-xs ${reason === text ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-accent'}`}>
                    {text}
                  </button>
                );
              })}
            </div>
            <textarea className="w-full min-h-[70px] rounded-md border border-input bg-transparent px-3 py-2 text-sm" maxLength={500}
              value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
              placeholder={t('support.reasonPlaceholder', { defaultValue: 'e.g. Trial balance not matching, call on 20 Dec' })} />
            {reason && !reasonOk(reason) && (
              <p className="text-xs text-muted-foreground mt-1">{t('support.reasonShort', { defaultValue: 'At least {{n}} characters.', n: MIN_REASON })}</p>
            )}
          </div>

          {/* Access allowed: Open client leads; asking for more is one click away. */}
          {canAsk && !useEmergency && !checking && state.on && !showAsk && (
            waiting ? (
              <p className="flex items-start gap-1.5 text-xs text-amber-800">
                <Clock className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                {t('support.askWaiting', {
                  defaultValue: 'Request sent {{time}}: {{level}} for {{duration}}. Waiting for the client to accept or reject.',
                  time: shortTime(waiting.createdAt), level: levelLabel(waiting.level).toLowerCase(), duration: durationLabel(waiting.duration),
                })}
              </p>
            ) : (
              <button type="button" onClick={() => setShowAsk(true)} className="text-xs font-medium text-primary underline underline-offset-2">
                {t('support.askForFixLink', { defaultValue: 'Need to fix something? Ask for view and fix' })}
              </button>
            )
          )}

          {canAsk && !useEmergency && !checking && (!state.on || showAsk) && (
            <div className="rounded-lg border p-3 space-y-2" data-testid="ask-box">
              <p className="text-sm font-medium">
                {state.on
                  ? t('support.askForFix', { defaultValue: 'Need to fix something? Ask for more access' })
                  : t('support.askTitle', { defaultValue: 'Ask the client for access' })}
              </p>
              {waiting ? (
                <p className="flex items-start gap-1.5 text-xs text-amber-800">
                  <Clock className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  {t('support.askWaiting', {
                    defaultValue: 'Request sent {{time}}: {{level}} for {{duration}}. Waiting for the client to accept or reject.',
                    time: shortTime(waiting.createdAt), level: levelLabel(waiting.level).toLowerCase(), duration: durationLabel(waiting.duration),
                  })}
                </p>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <select className={selectCls} value={askLevel} onChange={(e) => setAskLevel(e.target.value)} aria-label={t('support.askLevel', { defaultValue: 'Access' })}>
                    {levels.map((l) => <option key={l} value={l}>{levelLabel(l)}</option>)}
                  </select>
                  <select className={selectCls} value={askDuration} onChange={(e) => setAskDuration(e.target.value)} aria-label={t('support.askDuration', { defaultValue: 'For how long' })}>
                    {REQUEST_DURATIONS.map((d) => <option key={d} value={d}>{durationLabel(d)}</option>)}
                  </select>
                  <Button type="button" variant={state.on ? 'outline' : 'default'} onClick={ask} disabled={!reasonOk(reason) || busy} className="gap-1.5">
                    <Send className="w-3.5 h-3.5" />{t('support.askClient', { defaultValue: 'Ask the client' })}
                  </Button>
                </div>
              )}
            </div>
          )}

          {showEmergencyChoice && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
              <input type="checkbox" checked={emergency} onChange={(e) => setEmergency(e.target.checked)} />
              {state.on
                ? t('support.useEmergencyInstead', { defaultValue: 'Emergency (needs changes but the client allowed view only)' })
                : t('support.useEmergencyNow', { defaultValue: 'Emergency: open now without permission (2 hours, the client is told at once)' })}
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
            {(canOpenNormally || useEmergency) && (
              <Button type="submit" disabled={!canOpen || busy} className={useEmergency ? 'bg-red-600 hover:bg-red-700' : ''}>
                {useEmergency ? t('support.openEmergency', { defaultValue: 'Open (emergency)' }) : t('support.open', { defaultValue: 'Open client' })}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
