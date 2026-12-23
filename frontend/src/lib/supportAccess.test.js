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
