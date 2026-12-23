import { describe, it, expect } from 'vitest';
import { autoStartTour } from './tour';

describe('the welcome tour starts by itself', () => {
  it('for a client user who has not seen it', () => {
    expect(autoStartTour({ role: 'ADMIN' }, 'business', false)).toBe(true);
    expect(autoStartTour({ role: 'ADMIN' }, 'business', true)).toBe(false);
  });
  it('for GeoInfosys only on its own platform screens, never inside a client (support mode)', () => {
    expect(autoStartTour({ role: 'SUPER_ADMIN' }, 'platform', false)).toBe(true);
    expect(autoStartTour({ role: 'SUPER_ADMIN' }, 'business', false)).toBe(false);
    expect(autoStartTour({ role: 'SUPER_ADMIN' }, 'school', false)).toBe(false);
  });
});
