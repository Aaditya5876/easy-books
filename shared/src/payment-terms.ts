// Payment terms on a vendor / client: how many days they give (or get) to
// pay a bill. NET-30 = pay within 30 days of the bill date.
export const PAYMENT_TERMS = ['Immediate', 'NET-15', 'NET-30', 'NET-45', 'NET-60'] as const;
export type PaymentTerms = (typeof PAYMENT_TERMS)[number];

// Days to pay under the terms (0 = straight away / no terms).
export function paymentTermsDays(terms: string | null | undefined): number {
  const m = /^NET-(\d+)$/.exec(String(terms ?? ''));
  return m ? Number(m[1]) : 0;
}
