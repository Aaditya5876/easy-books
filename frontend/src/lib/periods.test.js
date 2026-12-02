import { describe, it, expect } from 'vitest';
import { fiscalYearPeriod, monthPeriod, previousFiscalYear, fiscalYearOfBs, bsDayToAd } from './periods';

describe('report periods (BS)', () => {
  it('a fiscal year runs Shrawan 1 to the last day of Ashadh', () => {
    const p = fiscalYearPeriod('2082-83');
    expect(p.from).toBe(bsDayToAd('2082-04-01'));
    expect(p.to < bsDayToAd('2083-04-01')).toBe(true);
    // The day after `to` is the next year's Shrawan 1.
    const next = new Date(`${p.to}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
    expect(next.toISOString().slice(0, 10)).toBe(bsDayToAd('2083-04-01'));
  });

  it('a BS month covers its own days only', () => {
    const p = monthPeriod('2083-08');
    expect(p.from).toBe(bsDayToAd('2083-08-01'));
    const next = new Date(`${p.to}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
    expect(next.toISOString().slice(0, 10)).toBe(bsDayToAd('2083-09-01'));
    const chaitra = monthPeriod('2083-12');
    const after = new Date(`${chaitra.to}T00:00:00Z`); after.setUTCDate(after.getUTCDate() + 1);
    expect(after.toISOString().slice(0, 10)).toBe(bsDayToAd('2084-01-01'));
  });

  it('fiscal year of a date and the year before', () => {
    expect(fiscalYearOfBs('2083-03-30')).toBe('2082-83');
    expect(fiscalYearOfBs('2083-04-01')).toBe('2083-84');
    expect(previousFiscalYear('2083-84')).toBe('2082-83');
  });
});
