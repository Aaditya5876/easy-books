import { paymentTermsDays } from './payment-terms';

// VAT Act 2052 s.17(9), as amended by Finance Ordinance No. 21 of 2083 (in
// force 23 Mangsir 2083 = 9 Dec 2026, no transitional rule): a VAT-registered
// buyer who has not paid a tax invoice in full within 180 days of its date
// can't take the input VAT credit on it, and must reverse a credit already
// taken in the first tax period after the 180 days. Paying later does not
// bring it back. Exception: a written agreement with the supplier, made
// before the supply, that sets special payment terms — paid within that
// period. A shorter agreed period changes nothing (the 180 days still apply),
// so the deadline is the later of the two.

export const VAT_CREDIT_RULE_START = '2026-12-09'; // first invoice date the rule covers (23 Mangsir 2083)
export const VAT_CREDIT_DAYS = 180;

const isoDay = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d;
};

export interface CreditAgreement {
  // When the written agreement was made; it counts only if on or before the bill date.
  date: Date | string | null | undefined;
  paymentTerms: string | null | undefined;
  creditDays?: number | null;
}

// Last day the bill can be paid in full and keep its input VAT credit
// (UTC midnight of that calendar day), or null when the rule doesn't apply:
// no VAT, or a bill dated before the rule started.
export function vatCreditDeadline(input: { billDate: Date | string; vatAmount: number; agreement?: CreditAgreement | null }): Date | null {
  const bill = isoDay(input.billDate);
  if (!(Number(input.vatAmount) > 0) || bill < VAT_CREDIT_RULE_START) return null;
  let days = VAT_CREDIT_DAYS;
  const a = input.agreement;
  if (a?.date && isoDay(a.date) <= bill) days = Math.max(days, paymentTermsDays(a.paymentTerms, a.creditDays));
  return addDays(bill, days);
}

// Days from `today` (YYYY-MM-DD) to the deadline: 0 = last day, negative = lapsed.
export function vatCreditDaysLeft(deadline: Date | string, today: string): number {
  return Math.round((new Date(`${isoDay(deadline)}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000);
}
