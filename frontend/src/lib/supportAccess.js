// Client data is private: GeoInfosys support opens a client only with the
// client's permission (Settings → Security) or as a logged emergency.
// Helpers shared by the client's Security tab and the super admin screens.

export const SUPPORT_REQUIRED_EVENT = 'support-session-required';
export const MIN_REASON = 10;
export const DURATIONS = ['24h', '7d', 'untilOff'];

const pick = (o, ...keys) => {
  for (const k of keys) if (o && o[k] !== undefined) return o[k];
  return undefined;
};

// From the API ({ access, until }) or a company row (supportAccess…).
export function accessState(src, now = new Date()) {
  const level = pick(src, 'access', 'supportAccess', 'support_access') || 'OFF';
  const until = pick(src, 'until', 'supportAccessUntil', 'support_access_until') ?? null;
  const on = (level === 'VIEW' || level === 'FULL') && (!until || new Date(until).getTime() > now.getTime());
  return on ? { on, level, until } : { on: false, level: 'OFF', until: null };
}

export function sessionState(s, now = new Date()) {
  if (s?.endedAt) return 'ended';
  return new Date(s?.expiresAt).getTime() > now.getTime() ? 'open' : 'expired';
}

export const reasonOk = (reason) => String(reason || '').trim().length >= MIN_REASON;

export function confirmNameMatches(typed, name) {
  const a = String(typed || '').trim().toLowerCase();
  return !!a && a === String(name || '').trim().toLowerCase();
}

export const isSupportRequiredError = (err) =>
  err?.response?.status === 403 && err?.response?.data?.code === 'SUPPORT_SESSION_REQUIRED';

// "20 Dec, 15:30" in the viewer's locale.
export const shortTime = (d) => (d ? new Date(d).toLocaleString('en-NP', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

// The super admin's last reason for each client, so the same work is one click.
const reasonKey = (companyId) => `onebook.supportReason.${companyId}`;
export function lastReason(companyId) {
  try { return (companyId && localStorage.getItem(reasonKey(companyId))) || ''; } catch { return ''; }
}
export function rememberReason(companyId, reason) {
  const r = String(reason || '').trim();
  if (!companyId || !reasonOk(r)) return;
  try { localStorage.setItem(reasonKey(companyId), r); } catch { /* private mode */ }
}

// "Emergency" inside a normal visit only makes sense when the client allowed view only.
export const emergencyChoiceShown = (state) => !!state?.on && state.level === 'VIEW';

// What GeoInfosys may ask the client for, given what is allowed now.
export const REQUEST_DURATIONS = ['24h', '7d'];
export function askLevels(state) {
  if (!state?.on) return ['VIEW', 'FULL'];
  return state.level === 'VIEW' ? ['FULL'] : [];
}

// Requests the client's admin still has to accept or reject.
export const waitingRequests = (list) => (list || []).filter((r) => r.status === 'PENDING');

// The client's help request still open (waiting for GeoInfosys, or being helped).
export const activeHelp = (list) => (list || []).find((h) => h.status === 'OPEN' || h.status === 'IN_PROGRESS') || null;
// The reason GeoInfosys gives when opening a client for a help request.
export const helpReason = (h) => `Help request: ${String(h?.problem || '').trim()}`.slice(0, 500);

// A "support access" notification arrived: screens showing a client's
// permission (the super admin's Clients list) reload it.
export const SUPPORT_ACCESS_CHANGED_EVENT = 'onebook:support-access-changed';

// Open client: what the client allows right now. live is the fresh answer from
// the server: undefined while it loads, null if the check failed (then the
// list's copy is used).
export function openClientView(live, row, now = new Date()) {
  if (live === undefined) return { checking: true, state: { on: false, level: 'OFF', until: null }, request: null };
  return { checking: false, state: accessState(live ?? row, now), request: live?.request ?? null };
}

// One-click reasons for opening a client (the reason box stays editable).
export const QUICK_REASONS = [
  { key: 'support.quickReason.setup', text: 'Initial setup of the account' },
  { key: 'support.quickReason.problem', text: 'Checking a problem the client reported' },
  { key: 'support.quickReason.training', text: 'Training call with the client' },
  { key: 'support.quickReason.data', text: 'Checking data before a report or filing' },
];
