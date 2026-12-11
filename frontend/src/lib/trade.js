import { round2 } from './bills';

// Import (purchase) / export (sale): a foreign currency and its rate, price
// terms, and costs paid to others (freight, insurance, fees…). Shown only when
// the box is ticked. value: see EMPTY_TRADE.
export const EMPTY_TRADE = {
  enabled: false, currency: 'USD', rate: '', rate_type: 'FIXED', terms: 'CIF', charges: [],
  country: '', declaration_number: '', declaration_date: '', // export only
};
export const CURRENCIES = ['USD', 'INR', 'CNY', 'EUR', 'GBP', 'AUD', 'JPY', 'AED', 'NPR'];
export const PRICE_TERMS = ['EXW', 'FOB', 'CFR', 'CIF'];
export const CHARGE_KINDS = ['FREIGHT', 'INSURANCE', 'CLEARING', 'LEGAL', 'TRANSPORT', 'BANK', 'OTHER'];

const num = (v) => (v === '' || v === null || v === undefined ? 0 : Number(v));
export const isForeign = (v) => !!v?.enabled && v.currency !== 'NPR';
// NPR for 1 unit of the bill's currency (1 for a rupee or local bill; 0 until typed).
export const tradeRate = (v) => (isForeign(v) ? num(v.rate) || 0 : 1);
export const chargesTotal = (v) => (v?.enabled ? round2(v.charges.reduce((s, c) => s + num(c.amount), 0)) : 0);

export function tradeError(v) {
  if (!v?.enabled) return null;
  if (!/^[A-Z]{3}$/.test(v.currency || '')) return 'tradeCurrency';
  if (isForeign(v) && !(num(v.rate) > 0)) return 'tradeRate';
  if (v.charges.some((c) => !(num(c.amount) > 0))) return 'tradeCharge';
  return null;
}

export function tradePayload(v, kind) {
  if (!v?.enabled || tradeError(v)) return undefined;
  return {
    currency: v.currency,
    ...(isForeign(v) ? { exchangeRate: num(v.rate), rateType: v.rate_type } : {}),
    priceTerms: v.terms || null,
    charges: v.charges.map((c) => ({
      kind: c.kind,
      ...(c.label?.trim() ? { label: c.label.trim() } : {}),
      amount: round2(c.amount),
      paymentMethod: c.method,
      ...(c.method !== 'CASH' && c.bank_account_id ? { bankAccountId: c.bank_account_id } : {}),
    })),
    ...(kind === 'sales' ? {
      ...(v.country.trim() ? { country: v.country.trim() } : {}),
      ...(v.declaration_number.trim() ? { declarationNumber: v.declaration_number.trim() } : {}),
      ...(v.declaration_date ? { declarationDate: v.declaration_date } : {}),
    } : {}),
  };
}

// The bill's lines (prices in the bill's currency) in NPR, each converted whole.
export const nprLineTotals = (items, v) => items.map((i) => round2((Number(i.total) || 0) * tradeRate(v)));
