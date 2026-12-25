import { describe, it, expect, vi, afterEach } from 'vitest';
import { fiscalYearPeriod, monthPeriod, previousFiscalYear, fiscalYearOfBs, bsDayToAd, fourMonthPeriods, fourMonthPeriodOf } from './periods';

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

// Four-monthly (chaumasik) VAT filing: Shrawan–Kartik, Mangsir–Falgun, Chaitra–Ashadh.
describe('four-monthly VAT periods', () => {
  afterEach(() => vi.useRealTimers());
  const after = (ad) => { const d = new Date(`${ad}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

  it('a fiscal year has three back-to-back periods covering the whole year', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2028-01-01T06:00:00Z')); // FY 2083-84 is over
    const ps = fourMonthPeriods('2083-84');
    expect(ps.map((p) => p.key)).toEqual(['2083-84-1', '2083-84-2', '2083-84-3']);
    expect(ps[0].from).toBe(bsDayToAd('2083-04-01'));
    expect(after(ps[0].to)).toBe(bsDayToAd('2083-08-01'));
    expect(ps[1].from).toBe(bsDayToAd('2083-08-01'));
    expect(after(ps[1].to)).toBe(bsDayToAd('2083-12-01'));
    expect(ps[2].from).toBe(bsDayToAd('2083-12-01'));
    expect(after(ps[2].to)).toBe(bsDayToAd('2084-04-01'));
    const fy = fiscalYearPeriod('2083-84');
    expect([ps[0].from, ps[2].to]).toEqual([fy.from, fy.to]);
    expect(ps.map((p) => p.months)).toEqual([['Shrawan', 'Kartik'], ['Mangsir', 'Falgun'], ['Chaitra', 'Ashadh']]);
  });

  it('only periods that have started are offered', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-25T06:00:00Z')); // 2083-09-10 (Poush)
    expect(fourMonthPeriods('2083-84').map((p) => p.key)).toEqual(['2083-84-1', '2083-84-2']);
  });

  it('the period a BS date falls in', () => {
    expect(fourMonthPeriodOf('2083-04-01')).toBe('2083-84-1');
    expect(fourMonthPeriodOf('2083-07-30')).toBe('2083-84-1');
    expect(fourMonthPeriodOf('2083-08-01')).toBe('2083-84-2');
    expect(fourMonthPeriodOf('2083-12-15')).toBe('2083-84-3');
    expect(fourMonthPeriodOf('2084-03-31')).toBe('2083-84-3');
  });
});
