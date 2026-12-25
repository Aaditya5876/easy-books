// Payment terms on a vendor / client: how many days they give (or get) to
// pay a bill. NET-30 = pay within 30 days of the bill date. CUSTOM = the days
// agreed between the two (creditDays on the vendor / client), e.g. under a
// written credit agreement.
export const PAYMENT_TERMS = ['Immediate', 'NET-15', 'NET-30', 'NET-45', 'NET-60', 'NET-90', 'NET-180', 'CUSTOM'] as const;
export type PaymentTerms = (typeof PAYMENT_TERMS)[number];

// Custom terms: 1 day to 10 years.
export const CREDIT_DAYS_MIN = 1;
export const CREDIT_DAYS_MAX = 3650;

// Days to pay under the terms (0 = straight away / no terms). CUSTOM takes
// the agreed `creditDays`.
export function paymentTermsDays(terms: string | null | undefined, creditDays?: number | null): number {
  if (terms === 'CUSTOM') {
    const d = Number(creditDays);
    return Number.isInteger(d) && d >= CREDIT_DAYS_MIN && d <= CREDIT_DAYS_MAX ? d : 0;
  }
  const m = /^NET-(\d+)$/.exec(String(terms ?? ''));
  return m ? Number(m[1]) : 0;
}
