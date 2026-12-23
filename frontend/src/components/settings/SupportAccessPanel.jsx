import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ShieldCheck, ShieldOff, Eye, Wrench, AlertTriangle, ChevronDown, ChevronRight, Check, X, Inbox, LifeBuoy, Paperclip } from 'lucide-react';
import GetHelpDialog from './GetHelpDialog';
import { fileUrl } from '@/lib/fileUrl';
import { supportApi } from '@/api';
import { Button } from '@/components/ui/button';
import { accessState, sessionState, shortTime, DURATIONS, waitingRequests, activeHelp } from '@/lib/supportAccess';

// Settings → Security (the company ADMIN): GeoInfosys support can open this
// company's data only while access is allowed here (or in a logged
// emergency). Every session and page opened is listed below.
export default function SupportAccessPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [level, setLevel] = useState('VIEW');
  const [duration, setDuration] = useState('24h');
  const [openId, setOpenId] = useState(null);
  const [helpOpen, setHelpOpen] = useState(false);

  const access = useQuery({ queryKey: ['support-access'], queryFn: () => supportApi.getAccess().then((r) => r.data) });
  const history = useQuery({ queryKey: ['support-history'], queryFn: () => supportApi.history().then((r) => r.data) });
  const requests = useQuery({ queryKey: ['support-requests'], queryFn: () => supportApi.requests().then((r) => r.data) });
  const help = useQuery({ queryKey: ['support-help'], queryFn: () => supportApi.helpList().then((r) => r.data) });
  const cancelHelp = useMutation({
    mutationFn: (id) => supportApi.cancelHelp(id),
    onSuccess: () => {
      ['support-help', 'support-access', 'support-history'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      toast.success(t('help.cancelled', { defaultValue: 'Help request cancelled. GeoInfosys support access is off.' }));
    },
    onError: (err) => toast.error(err?.response?.data?.message || t('help.cancelFailed', { defaultValue: 'Could not cancel' })),
  });
  const activity = useQuery({
    queryKey: ['support-activity', openId],
    queryFn: () => supportApi.activity(openId).then((r) => r.data),
    enabled: !!openId,
  });

  const save = useMutation({
    mutationFn: ({ a, d }) => supportApi.setAccess(a, d),
    onSuccess: (_r, { a }) => {
      qc.invalidateQueries({ queryKey: ['support-access'] });
      qc.invalidateQueries({ queryKey: ['support-history'] });
      toast.success(a === 'OFF'
        ? t('support.turnedOff', { defaultValue: 'Support access is off. GeoInfosys cannot open your data.' })
        : t('support.allowed', { defaultValue: 'Support access allowed' }));
    },
    onError: (err) => toast.error(err?.response?.data?.message || t('support.saveFailed', { defaultValue: 'Could not change support access' })),
  });

  // Accept opens access exactly as GeoInfosys asked; reject opens nothing.
  const answer = useMutation({
    mutationFn: ({ id, accept }) => (accept ? supportApi.accept(id) : supportApi.reject(id)),
    onSuccess: (_r, { accept }) => {
      ['support-access', 'support-history', 'support-requests'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      toast.success(accept
        ? t('support.requestAccepted', { defaultValue: 'Accepted. GeoInfosys support can open your data as asked.' })
        : t('support.requestRejected', { defaultValue: 'Rejected. Nothing was opened.' }));
    },
    onError: (err) => {
      qc.invalidateQueries({ queryKey: ['support-requests'] });
      toast.error(err?.response?.data?.message || t('support.answerFailed', { defaultValue: 'Could not answer the request' }));
    },
  });

  const state = accessState(access.data);
  const levelLabel = (l) => (l === 'FULL'
    ? t('support.levelFull', { defaultValue: 'View and fix' })
    : t('support.levelView', { defaultValue: 'View only' }));
  const durationLabel = (d) => ({
    '24h': t('support.dur24h', { defaultValue: '24 hours' }),
    '7d': t('support.dur7d', { defaultValue: '7 days' }),
    untilOff: t('support.durUntilOff', { defaultValue: 'Until I turn it off' }),
  })[d];
  const kindLabel = (k) => (k === 'EMERGENCY'
    ? t('support.kindEmergency', { defaultValue: 'Emergency' })
    : t('support.kindGranted', { defaultValue: 'With your permission' }));
  const stateLabel = (s) => ({
    open: t('support.stateOpen', { defaultValue: 'Open now' }),
    ended: t('support.stateEnded', { defaultValue: 'Ended' }),
    expired: t('support.stateExpired', { defaultValue: 'Timed out' }),
  })[sessionState(s)];
  const actionLabel = (a) => ({
    VIEW: t('support.actView', { defaultValue: 'Viewed' }),
    CREATE: t('support.actCreate', { defaultValue: 'Added' }),
    UPDATE: t('support.actUpdate', { defaultValue: 'Changed' }),
    DELETE: t('support.actDelete', { defaultValue: 'Deleted' }),
  })[a] || a;

  const requestStatusLabel = (st) => ({
    PENDING: t('support.reqPending', { defaultValue: 'Waiting for your answer' }),
    ACCEPTED: t('support.reqAccepted', { defaultValue: 'Accepted' }),
    REJECTED: t('support.reqRejected', { defaultValue: 'Rejected' }),
    EXPIRED: t('support.reqExpired', { defaultValue: 'Expired (not answered)' }),
  })[st] || st;
  const helpStatusLabel = (h) => ({
    OPEN: t('help.stOpen', { defaultValue: 'Waiting for GeoInfosys' }),
    IN_PROGRESS: t('help.stHelping', { defaultValue: '{{who}} is helping', who: h.acceptedByName || 'GeoInfosys' }),
    SOLVED: t('help.stSolved', { defaultValue: 'Solved by {{who}}', who: h.solvedByName || 'GeoInfosys' }),
    CANCELLED: t('help.stCancelled', { defaultValue: 'Cancelled' }),
  })[h.status] || h.status;
  const helpList = help.data || [];
  const currentHelp = activeHelp(helpList);
  const waiting = waitingRequests(requests.data);
  const answered = (requests.data || []).filter((r) => r.status !== 'PENDING');
  const sessions = history.data?.sessions || [];
  const changes = history.data?.changes || [];

  return (
    <div className="space-y-5">
      {/* GeoInfosys asks: accept or reject */}
      {waiting.map((r) => (
        <div key={r.id} className="rounded-xl border-2 border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-5 space-y-3" data-testid="support-request">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 bg-amber-100 text-amber-700">
              <Inbox className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="font-semibold">{t('support.requestTitle', { defaultValue: 'GeoInfosys support asks for access' })}</h3>
              <p className="text-sm">
                {t('support.requestBody', {
                  defaultValue: '{{who}} asks for {{level}} for {{duration}}.',
                  who: r.requestedByName, level: levelLabel(r.level).toLowerCase(), duration: durationLabel(r.duration),
                })}
              </p>
              <p className="text-sm"><span className="text-muted-foreground">{t('support.colReason', { defaultValue: 'Reason' })}:</span> {r.reason}</p>
              <p className="text-xs text-muted-foreground">
                {t('support.requestSent', { defaultValue: 'Sent {{time}}. Expires {{expires}} if not answered.', time: shortTime(r.createdAt), expires: shortTime(r.expiresAt) })}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => answer.mutate({ id: r.id, accept: true })} disabled={answer.isPending}>
              <Check className="w-4 h-4 mr-1.5" />{t('support.accept', { defaultValue: 'Accept' })}
            </Button>
            <Button type="button" variant="outline" className="text-red-700 border-red-200 hover:bg-red-50" onClick={() => answer.mutate({ id: r.id, accept: false })} disabled={answer.isPending}>
              <X className="w-4 h-4 mr-1.5" />{t('support.reject', { defaultValue: 'Reject' })}
            </Button>
          </div>
        </div>
      ))}

      {/* Ask GeoInfosys for help */}
      <div className="bg-card rounded-xl border p-5 space-y-3" data-testid="help-section">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 bg-sky-100 text-sky-700"><LifeBuoy className="w-5 h-5" /></div>
            <div className="space-y-1">
              <h3 className="font-semibold">{t('help.sectionTitle', { defaultValue: 'Need help from GeoInfosys?' })}</h3>
              <p className="text-sm text-muted-foreground">{t('help.sectionExplain', { defaultValue: 'Describe the problem. When GeoInfosys accepts, they can view and fix your data for the time you choose. Access turns off when it is solved.' })}</p>
            </div>
          </div>
          <Button type="button" onClick={() => setHelpOpen(true)} disabled={!!currentHelp}>
            <LifeBuoy className="w-4 h-4 mr-1.5" />{t('help.title', { defaultValue: 'Get help from GeoInfosys' })}
          </Button>
        </div>
        {helpList.length > 0 && (
          <ul className="text-sm divide-y border rounded-lg">
            {helpList.slice(0, 10).map((h) => (
              <li key={h.id} className="p-3 space-y-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-muted-foreground whitespace-nowrap">{shortTime(h.createdAt)}</span>
                  <span className={h.status === 'IN_PROGRESS' ? 'font-medium text-sky-700' : h.status === 'SOLVED' ? 'font-medium text-emerald-700' : h.status === 'OPEN' ? 'font-medium text-amber-700' : 'text-muted-foreground'}>
                    {helpStatusLabel(h)}
                  </span>
                  {(h.status === 'OPEN' || h.status === 'IN_PROGRESS') && (
                    <Button type="button" size="sm" variant="outline" className="ml-auto h-7" onClick={() => cancelHelp.mutate(h.id)} disabled={cancelHelp.isPending}>
                      <X className="w-3.5 h-3.5 mr-1" />{t('help.cancel', { defaultValue: 'Cancel request' })}
                    </Button>
                  )}
                </div>
                <p>{h.problem}</p>
                {h.files?.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {h.files.map((f, i) => (
                      <a key={f} href={fileUrl(f)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                        <Paperclip className="w-3 h-3" />{t('help.screenshotN', { defaultValue: 'Screenshot {{n}}', n: i + 1 })}
                      </a>
                    ))}
                  </div>
                )}
                {h.status === 'SOLVED' && h.solvedNote && (
                  <p className="text-xs text-muted-foreground">{t('help.whatWasDone', { defaultValue: 'What was done: {{note}}', note: h.solvedNote })}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <GetHelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />

      {/* Current permission */}
      <div className="bg-card rounded-xl border p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${state.on ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
            {state.on ? <ShieldCheck className="w-5 h-5" /> : <ShieldOff className="w-5 h-5" />}
          </div>
          <div className="space-y-1">
            <h3 className="font-semibold">{t('support.title', { defaultValue: 'GeoInfosys support access' })}</h3>
            <p className="text-sm text-muted-foreground">
              {t('support.explain', { defaultValue: 'Your data is private. GeoInfosys staff cannot open it unless you allow support access here. Every visit is recorded below, with the reason they gave.' })}
            </p>
            <p className="text-sm font-medium" data-testid="support-state">
              {state.on
                ? t('support.stateOn', {
                  defaultValue: 'Allowed: {{level}}, {{until}}',
                  level: levelLabel(state.level),
                  until: state.until
                    ? t('support.until', { defaultValue: 'until {{time}}', time: shortTime(state.until) })
                    : t('support.untilOffLower', { defaultValue: 'until you turn it off' }),
                })
                : t('support.stateOff', { defaultValue: 'Off: GeoInfosys cannot open your data.' })}
            </p>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          {['VIEW', 'FULL'].map((l) => (
            <button key={l} type="button" onClick={() => setLevel(l)}
              className={`text-left rounded-lg border p-3 transition ${level === l ? 'border-primary ring-1 ring-primary bg-primary/5' : 'hover:bg-muted/50'}`}>
              <div className="flex items-center gap-2 font-medium text-sm">
                {l === 'FULL' ? <Wrench className="w-4 h-4" /> : <Eye className="w-4 h-4" />}{levelLabel(l)}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {l === 'FULL'
                  ? t('support.levelFullHint', { defaultValue: 'They can look and fix things (for example correct an entry). Every change is recorded.' })
                  : t('support.levelViewHint', { defaultValue: 'They can look but not change anything.' })}
              </p>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{t('support.forHowLong', { defaultValue: 'For how long:' })}</span>
          {DURATIONS.map((d) => (
            <Button key={d} type="button" size="sm" variant={duration === d ? 'default' : 'outline'} onClick={() => setDuration(d)}>
              {durationLabel(d)}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => save.mutate({ a: level, d: duration })} disabled={save.isPending}>
            <ShieldCheck className="w-4 h-4 mr-1.5" />{state.on ? t('support.update', { defaultValue: 'Update access' }) : t('support.allow', { defaultValue: 'Allow support access' })}
          </Button>
          {state.on && (
            <Button type="button" variant="outline" className="text-red-700 border-red-200 hover:bg-red-50" onClick={() => save.mutate({ a: 'OFF' })} disabled={save.isPending}>
              <ShieldOff className="w-4 h-4 mr-1.5" />{t('support.turnOff', { defaultValue: 'Turn off now' })}
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {t('support.emergencyNote', { defaultValue: 'In a real emergency (the app is down or your data needs urgent repair and you cannot be reached), GeoInfosys can open it for at most 2 hours. You get a notification and an email at once, and it shows below as Emergency.' })}
        </p>
      </div>

      {/* History */}
      <div className="bg-card rounded-xl border p-5 space-y-3">
        <h3 className="font-semibold">{t('support.historyTitle', { defaultValue: 'Who opened your data' })}</h3>
        {sessions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('support.noSessions', { defaultValue: 'GeoInfosys support has never opened your data.' })}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground border-b">
                  <th className="py-2 pr-3"></th>
                  <th className="py-2 pr-3">{t('support.colWhen', { defaultValue: 'When' })}</th>
                  <th className="py-2 pr-3">{t('support.colWho', { defaultValue: 'Who' })}</th>
                  <th className="py-2 pr-3">{t('support.colReason', { defaultValue: 'Reason' })}</th>
                  <th className="py-2 pr-3">{t('support.colType', { defaultValue: 'Type' })}</th>
                  <th className="py-2 pr-3">{t('support.colActivity', { defaultValue: 'Viewed / changed' })}</th>
                  <th className="py-2">{t('support.colStatus', { defaultValue: 'Status' })}</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <Fragment key={s.id}>
                    <tr className="border-b align-top cursor-pointer hover:bg-muted/40" onClick={() => setOpenId(openId === s.id ? null : s.id)}>
                      <td className="py-2 pr-1">{openId === s.id ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">{shortTime(s.startedAt)}</td>
                      <td className="py-2 pr-3">{s.userName}<div className="text-xs text-muted-foreground">{s.userEmail}</div></td>
                      <td className="py-2 pr-3 max-w-xs">{s.reason}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {s.kind === 'EMERGENCY'
                          ? <span className="inline-flex items-center gap-1 text-red-700 font-medium"><AlertTriangle className="w-3.5 h-3.5" />{kindLabel(s.kind)}</span>
                          : kindLabel(s.kind)}
                        <div className="text-xs text-muted-foreground">{levelLabel(s.level)}</div>
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">{s.pagesViewed} / {s.changesMade}</td>
                      <td className="py-2 whitespace-nowrap">{stateLabel(s)}</td>
                    </tr>
                    {openId === s.id && (
                      <tr className="border-b bg-muted/30">
                        <td></td>
                        <td colSpan={6} className="py-2">
                          {activity.isLoading ? (
                            <p className="text-xs text-muted-foreground">{t('support.loading', { defaultValue: 'Loading…' })}</p>
                          ) : (activity.data || []).length === 0 ? (
                            <p className="text-xs text-muted-foreground">{t('support.noActivity', { defaultValue: 'Nothing was opened in this session.' })}</p>
                          ) : (
                            <ul className="text-xs space-y-0.5 max-h-60 overflow-y-auto">
                              {activity.data.map((a) => (
                                <li key={a.id} className="flex gap-3">
                                  <span className="text-muted-foreground whitespace-nowrap">{new Date(a.createdAt).toLocaleTimeString('en-NP', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                                  <span className={a.action === 'VIEW' ? '' : 'font-medium text-amber-800'}>{actionLabel(a.action)}</span>
                                  <span className="font-mono">{a.module}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {answered.length > 0 && (
        <div className="bg-card rounded-xl border p-5 space-y-2">
          <h3 className="font-semibold">{t('support.requestsTitle', { defaultValue: 'Requests from GeoInfosys' })}</h3>
          <ul className="text-sm space-y-1">
            {answered.map((r) => (
              <li key={r.id} className="flex flex-wrap gap-x-3">
                <span className="text-muted-foreground whitespace-nowrap">{shortTime(r.createdAt)}</span>
                <span>{r.requestedByName}</span>
                <span>{levelLabel(r.level)} · {durationLabel(r.duration)}</span>
                <span className="text-muted-foreground max-w-md truncate" title={r.reason}>{r.reason}</span>
                <span className={r.status === 'ACCEPTED' ? 'font-medium text-emerald-700' : r.status === 'REJECTED' ? 'font-medium text-red-700' : 'text-muted-foreground'}>
                  {requestStatusLabel(r.status)}{r.answeredByName ? ` (${r.answeredByName})` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {changes.length > 0 && (
        <div className="bg-card rounded-xl border p-5 space-y-2">
          <h3 className="font-semibold">{t('support.changesTitle', { defaultValue: 'Permission changes' })}</h3>
          <ul className="text-sm space-y-1">
            {changes.map((c) => (
              <li key={c.id} className="flex flex-wrap gap-x-3">
                <span className="text-muted-foreground whitespace-nowrap">{shortTime(c.createdAt)}</span>
                <span>{c.byName}</span>
                <span className="font-medium">
                  {c.access === 'OFF' ? t('support.changedOff', { defaultValue: 'turned it off' }) : t('support.changedOn', {
                    defaultValue: 'allowed {{level}} {{until}}',
                    level: levelLabel(c.access).toLowerCase(),
                    until: c.until ? t('support.until', { defaultValue: 'until {{time}}', time: shortTime(c.until) }) : t('support.untilOffLower', { defaultValue: 'until you turn it off' }),
                  })}
                </span>
                {c.note && <span className="text-muted-foreground">({c.note})</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
