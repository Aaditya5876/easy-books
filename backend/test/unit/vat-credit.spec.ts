import { paymentTermsDays, vatCreditDaysLeft, vatCreditDeadline, VAT_CREDIT_RULE_START } from '@easy-books/shared';

// VAT Act s.17(9) (Finance Ordinance 2083): the last day a VAT bill can be
// paid in full and keep its input VAT credit.
describe('vatCreditDeadline', () => {
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

  it('bill date + 180 days', () => {
    expect(day(vatCreditDeadline({ billDate: '2026-12-25', vatAmount: 130 }))).toBe('2027-06-23');
  });

  it('starts with bills dated 9 Dec 2026 (23 Mangsir 2083); older bills are not covered', () => {
    expect(VAT_CREDIT_RULE_START).toBe('2026-12-09');
    expect(day(vatCreditDeadline({ billDate: '2026-12-09', vatAmount: 130 }))).toBe('2027-06-07');
    expect(vatCreditDeadline({ billDate: '2026-12-08', vatAmount: 130 })).toBeNull();
  });

  it('no VAT, no deadline', () => {
    expect(vatCreditDeadline({ billDate: '2026-12-25', vatAmount: 0 })).toBeNull();
  });

  it('accepts a Date (UTC midnight, as bills are stored)', () => {
    expect(day(vatCreditDeadline({ billDate: new Date('2026-12-25T00:00:00Z'), vatAmount: 1 }))).toBe('2027-06-23');
  });

  it('a written agreement on or before the bill date with a longer period moves the deadline', () => {
    const agreement = { date: '2026-12-01', paymentTerms: 'CUSTOM', creditDays: 365 };
    expect(day(vatCreditDeadline({ billDate: '2026-12-25', vatAmount: 130, agreement }))).toBe('2027-12-25');
    expect(day(vatCreditDeadline({ billDate: '2026-12-25', vatAmount: 130, agreement: { ...agreement, date: '2026-12-25' } }))).toBe('2027-12-25');
  });

  it('…a shorter agreed period keeps the 180 days; an agreement after the bill, or without a date, does not count', () => {
    expect(day(vatCreditDeadline({ billDate: '2026-12-25', vatAmount: 130, agreement: { date: '2026-12-01', paymentTerms: 'NET-60' } }))).toBe('2027-06-23');
    expect(day(vatCreditDeadline({ billDate: '2026-12-25', vatAmount: 130, agreement: { date: '2026-12-26', paymentTerms: 'CUSTOM', creditDays: 365 } }))).toBe('2027-06-23');
    expect(day(vatCreditDeadline({ billDate: '2026-12-25', vatAmount: 130, agreement: { date: null, paymentTerms: 'CUSTOM', creditDays: 365 } }))).toBe('2027-06-23');
  });

  it('days left: 0 on the last day, negative once lapsed', () => {
    expect(vatCreditDaysLeft('2027-06-23', '2027-06-23')).toBe(0);
    expect(vatCreditDaysLeft('2027-06-23', '2027-06-03')).toBe(20);
    expect(vatCreditDaysLeft(new Date('2027-06-23T00:00:00Z'), '2027-06-24')).toBe(-1);
  });
});

describe('paymentTermsDays', () => {
  it('NET-xx and custom days', () => {
    expect([paymentTermsDays('NET-90'), paymentTermsDays('NET-180'), paymentTermsDays('Immediate'), paymentTermsDays(null)]).toEqual([90, 180, 0, 0]);
    expect([paymentTermsDays('CUSTOM', 240), paymentTermsDays('CUSTOM', 0), paymentTermsDays('CUSTOM', 4000), paymentTermsDays('CUSTOM', null)]).toEqual([240, 0, 0, 0]);
  });
});
