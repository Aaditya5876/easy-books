import { describe, it, expect } from 'vitest';
import { accessState, sessionState, confirmNameMatches, reasonOk, SUPPORT_REQUIRED_EVENT, isSupportRequiredError } from './supportAccess';

const now = new Date('2026-12-20T10:00:00Z');

describe('accessState: what the client allows now', () => {
  it('off, or ran out', () => {
    expect(accessState({ access: 'OFF', until: null }, now)).toEqual({ on: false, level: 'OFF', until: null });
    expect(accessState({ supportAccess: 'VIEW', supportAccessUntil: '2026-12-20T09:00:00Z' }, now).on).toBe(false);
    expect(accessState(null, now).on).toBe(false);
  });
  it('on, with an end or until turned off (API or company row shape)', () => {
    expect(accessState({ access: 'VIEW', until: '2026-12-21T10:00:00Z' }, now)).toEqual({ on: true, level: 'VIEW', until: '2026-12-21T10:00:00Z' });
    expect(accessState({ supportAccess: 'FULL', supportAccessUntil: null }, now)).toEqual({ on: true, level: 'FULL', until: null });
    expect(accessState({ support_access: 'FULL', support_access_until: null }, now).on).toBe(true);
  });
});

describe('sessionState', () => {
  it('open, ended or timed out', () => {
    expect(sessionState({ endedAt: null, expiresAt: '2026-12-20T11:00:00Z' }, now)).toBe('open');
    expect(sessionState({ endedAt: '2026-12-20T09:30:00Z', expiresAt: '2026-12-20T11:00:00Z' }, now)).toBe('ended');
    expect(sessionState({ endedAt: null, expiresAt: '2026-12-20T09:00:00Z' }, now)).toBe('expired');
  });
});

describe('checks before opening a client', () => {
  it('a reason of at least 10 characters', () => {
    expect(reasonOk('fix')).toBe(false);
    expect(reasonOk('   Trial balance   ')).toBe(true);
  });
  it('emergency needs the company name typed (any case, spaces ignored at the ends)', () => {
    expect(confirmNameMatches(' gopal store ', 'Gopal Store')).toBe(true);
    expect(confirmNameMatches('Gopal', 'Gopal Store')).toBe(false);
    expect(confirmNameMatches('', '')).toBe(false);
  });
});

describe('isSupportRequiredError', () => {
  it('spots the API answer that a support session is needed', () => {
    expect(isSupportRequiredError({ response: { status: 403, data: { code: 'SUPPORT_SESSION_REQUIRED' } } })).toBe(true);
    expect(isSupportRequiredError({ response: { status: 403, data: { code: 'SUPPORT_VIEW_ONLY' } } })).toBe(false);
    expect(isSupportRequiredError({ response: { status: 401 } })).toBe(false);
    expect(typeof SUPPORT_REQUIRED_EVENT).toBe('string');
  });
});

describe('remembering the last reason, per client', () => {
  const store = {};
  globalThis.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };

  it('returns the reason last used for that client only', async () => {
    const { lastReason, rememberReason } = await import('./supportAccess');
    expect(lastReason('c1')).toBe('');
    rememberReason('c1', '  Setting up the company  ');
    expect(lastReason('c1')).toBe('Setting up the company');
    expect(lastReason('c2')).toBe('');
  });

  it('does not keep a reason that is too short', async () => {
    const { lastReason, rememberReason } = await import('./supportAccess');
    rememberReason('c3', 'fix');
    expect(lastReason('c3')).toBe('');
  });
});

describe('the emergency choice', () => {
  it('shows only when the client allowed view only', async () => {
    const { emergencyChoiceShown } = await import('./supportAccess');
    expect(emergencyChoiceShown({ on: true, level: 'VIEW' })).toBe(true);
    expect(emergencyChoiceShown({ on: true, level: 'FULL' })).toBe(false);
    expect(emergencyChoiceShown({ on: false, level: 'OFF' })).toBe(false);
  });
});

describe('what GeoInfosys can ask for', () => {
  it('off: view only or view and fix; view only: view and fix; view and fix: nothing more', async () => {
    const { askLevels, REQUEST_DURATIONS } = await import('./supportAccess');
    expect(askLevels({ on: false, level: 'OFF' })).toEqual(['VIEW', 'FULL']);
    expect(askLevels({ on: true, level: 'VIEW' })).toEqual(['FULL']);
    expect(askLevels({ on: true, level: 'FULL' })).toEqual([]);
    expect(REQUEST_DURATIONS).toEqual(['24h', '7d']);
  });

  it('only waiting requests need an answer', async () => {
    const { waitingRequests } = await import('./supportAccess');
    const list = [{ id: 1, status: 'PENDING' }, { id: 2, status: 'ACCEPTED' }, { id: 3, status: 'EXPIRED' }];
    expect(waitingRequests(list).map((r) => r.id)).toEqual([1]);
    expect(waitingRequests(undefined)).toEqual([]);
  });
});

describe('help requests', () => {
  it('the open one (waiting or being helped) blocks a new request', async () => {
    const { activeHelp, helpReason } = await import('./supportAccess');
    expect(activeHelp([{ id: 1, status: 'SOLVED' }, { id: 2, status: 'IN_PROGRESS' }])?.id).toBe(2);
    expect(activeHelp([{ id: 1, status: 'OPEN' }])?.id).toBe(1);
    expect(activeHelp([{ id: 1, status: 'CANCELLED' }])).toBeNull();
    expect(activeHelp(undefined)).toBeNull();
    // The reason GeoInfosys gives when opening the client comes from the problem.
    expect(helpReason({ problem: 'Trial balance not matching' })).toBe('Help request: Trial balance not matching');
    expect(helpReason({ problem: 'x'.repeat(600) }).length).toBeLessThanOrEqual(500);
  });
});

describe('Open client: uses what the client allows right now', () => {
  it('waits for the live answer instead of trusting the list loaded earlier', async () => {
    const { openClientView } = await import('./supportAccess');
    const staleRow = { supportAccess: 'OFF', supportAccessUntil: null };
    expect(openClientView(undefined, staleRow).checking).toBe(true);
    const until = new Date(Date.now() + 3600e3).toISOString();
    const live = { access: 'FULL', until, request: null };
    expect(openClientView(live, staleRow)).toMatchObject({ checking: false, state: { on: true, level: 'FULL' }, request: null });
  });
  it('shows a request still waiting for the client', async () => {
    const { openClientView } = await import('./supportAccess');
    const request = { id: 'r1', status: 'PENDING', level: 'FULL', duration: '24h' };
    expect(openClientView({ access: 'OFF', until: null, request }, {}).request).toBe(request);
  });
  it('falls back to the list if the live check fails', async () => {
    const { openClientView } = await import('./supportAccess');
    const row = { supportAccess: 'VIEW', supportAccessUntil: null };
    expect(openClientView(null, row)).toMatchObject({ checking: false, state: { on: true, level: 'VIEW' } });
  });
  it('the event that tells screens support access changed has a fixed name', async () => {
    const { SUPPORT_ACCESS_CHANGED_EVENT } = await import('./supportAccess');
    expect(SUPPORT_ACCESS_CHANGED_EVENT).toBe('onebook:support-access-changed');
  });
});

describe('one-click reasons for opening a client', () => {
  it('each is long enough for the server and has a translation key', async () => {
    const { QUICK_REASONS, reasonOk } = await import('./supportAccess');
    expect(QUICK_REASONS.length).toBeGreaterThanOrEqual(3);
    for (const r of QUICK_REASONS) {
      expect(reasonOk(r.text)).toBe(true);
      expect(r.key).toMatch(/^support\.quickReason\./);
    }
  });
});
