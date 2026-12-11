import { describe, it, expect } from 'vitest';
import { nepalToday } from './nepalToday';

describe('nepalToday', () => {
  it('is already the new day just after midnight in Nepal', () => {
    expect(nepalToday(new Date('2026-12-11T18:45:00Z'))).toBe('2026-12-12'); // 00:30 NPT
    expect(nepalToday(new Date('2026-12-11T17:00:00Z'))).toBe('2026-12-11'); // 22:45 NPT
  });
});
