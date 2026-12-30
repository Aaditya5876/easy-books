import { describe, expect, it } from 'vitest';
import { isSchoolDevice, rememberSchoolDevice } from './schoolDevice';

// A tiny stand-in for the browser's localStorage.
const memoryStorage = () => {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)) };
};

const school = { role: 'ADMIN', defaultCompanyId: 'c1', defaultCompany: { businessType: 'SCHOOL' } };
const shop = { role: 'ADMIN', defaultCompanyId: 'c2', defaultCompany: { businessType: 'RETAIL' } };

describe('"Sign in to the Portal" link on the staff login page', () => {
  it('is hidden on a device no school user has signed in on', () => {
    expect(isSchoolDevice(memoryStorage())).toBe(false);
  });

  it('shows once a school user (any role) has signed in on this device', () => {
    for (const role of ['ADMIN', 'ACCOUNTANT', 'STAFF', 'TEACHER', 'LIBRARIAN']) {
      const s = memoryStorage();
      rememberSchoolDevice({ ...school, role }, s);
      expect(isSchoolDevice(s)).toBe(true);
    }
  });

  it('stays hidden for business users', () => {
    const s = memoryStorage();
    rememberSchoolDevice(shop, s);
    expect(isSchoolDevice(s)).toBe(false);
  });

  it('a super admin with no company of their own does not mark the device', () => {
    const s = memoryStorage();
    rememberSchoolDevice({ role: 'SUPER_ADMIN', defaultCompanyId: null }, s);
    expect(isSchoolDevice(s)).toBe(false);
  });

  it('a business user later on a school device does not hide it again', () => {
    const s = memoryStorage();
    rememberSchoolDevice(school, s);
    rememberSchoolDevice(shop, s);
    expect(isSchoolDevice(s)).toBe(true);
  });

  it('copes with no user and with storage the browser blocks', () => {
    expect(() => rememberSchoolDevice(null, memoryStorage())).not.toThrow();
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(() => rememberSchoolDevice(school, blocked)).not.toThrow();
    expect(isSchoolDevice(blocked)).toBe(false);
  });
});
