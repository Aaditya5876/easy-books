import { BadRequestException } from '@nestjs/common';
import { BillPaymentMethod, parseDate, parseMethod, round2 } from './bill-payment';

// Import (purchase) / export (sale) bills: priced in a foreign currency,
// with freight, insurance, clearing / legal fees… paid to others.
export const PRICE_TERMS = ['EXW', 'FOB', 'CFR', 'CIF'] as const;
export const CHARGE_KINDS = ['FREIGHT', 'INSURANCE', 'CLEARING', 'LEGAL', 'TRANSPORT', 'BANK', 'OTHER'] as const;
export const CHARGE_LABELS: Record<string, string> = {
  FREIGHT: 'Freight', INSURANCE: 'Insurance', CLEARING: 'Clearing / agent fee', LEGAL: 'Legal / documentation fee',
  TRANSPORT: 'Local transport', BANK: 'Bank / LC charges', OTHER: 'Other cost',
};
// FIXED: the rate agreed when the deal was made — the party is owed the NPR at
// that rate. FLOATING: each payment is converted at that day's rate.
export type RateType = 'FIXED' | 'FLOATING';

export interface TradeChargeInput {
  kind: string;
  label?: string;
  amount: number;
  paymentMethod: BillPaymentMethod;
  bankAccountId?: string;
}

export interface TradeInput {
  currency: string; // 'USD'; 'NPR' = priced in rupees
  exchangeRate: number; // NPR for 1 unit of the currency (1 for NPR)
  rateType: RateType;
  priceTerms: string | null;
  charges: TradeChargeInput[];
  // Export only: where it went and the customs export declaration.
  country?: string;
  declarationNumber?: string;
  declarationDate?: Date;
}

const MAX_RATE = 100_000;
const text = (v: unknown, max = 80) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const money = (v: unknown, label: string) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) throw new BadRequestException(`${label} must be more than 0`);
  return round2(n);
};

export function parseRate(raw: unknown, label = 'Exchange rate'): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > MAX_RATE) throw new BadRequestException(`${label} must be a number more than 0`);
  return Math.round(n * 10_000) / 10_000;
}

// `trade` on a new bill. Missing / null = an ordinary local bill.
export function parseTrade(raw: unknown, kind: 'IMPORT' | 'EXPORT'): TradeInput | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequestException(`Invalid ${kind === 'IMPORT' ? 'import' : 'export'} details`);
  const t = raw as Record<string, unknown>;
  const currency = typeof t.currency === 'string' ? t.currency.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(currency)) throw new BadRequestException('Currency must be a 3-letter code (e.g. USD, INR, CNY)');
  const local = currency === 'NPR';
  const exchangeRate = local ? 1 : parseRate(t.exchangeRate);
  let rateType: RateType = 'FIXED';
  if (!local && t.rateType !== undefined && t.rateType !== null && t.rateType !== '') {
    if (t.rateType !== 'FIXED' && t.rateType !== 'FLOATING') throw new BadRequestException('Exchange rate must be FIXED (agreed) or FLOATING');
    rateType = t.rateType;
  }
  let priceTerms: string | null = null;
  if (t.priceTerms !== undefined && t.priceTerms !== null && t.priceTerms !== '') {
    if (!(PRICE_TERMS as readonly string[]).includes(t.priceTerms as string)) throw new BadRequestException(`Price terms must be one of ${PRICE_TERMS.join(', ')}`);
    priceTerms = t.priceTerms as string;
  }
  if (t.charges !== undefined && t.charges !== null && !Array.isArray(t.charges)) throw new BadRequestException('Invalid import / export costs');
  const rawCharges = (t.charges as unknown[] | undefined) ?? [];
  if (rawCharges.length > 20) throw new BadRequestException('Too many import / export costs (20 at most)');
  const charges = rawCharges.map((c) => {
    if (!c || typeof c !== 'object') throw new BadRequestException('Invalid import / export cost');
    const r = c as Record<string, unknown>;
    if (!(CHARGE_KINDS as readonly string[]).includes(r.kind as string)) throw new BadRequestException(`Cost type must be one of ${CHARGE_KINDS.join(', ')}`);
    const kindLabel = CHARGE_LABELS[r.kind as string];
    const paymentMethod = parseMethod(r.paymentMethod);
    return {
      kind: r.kind as string,
      label: text(r.label, 60),
      amount: money(r.amount, kindLabel),
      paymentMethod,
      bankAccountId: paymentMethod === 'CASH' ? undefined : text(r.bankAccountId),
    };
  });
  const out: TradeInput = { currency, exchangeRate, rateType, priceTerms, charges };
  if (kind === 'EXPORT') {
    out.country = text(t.country, 60);
    out.declarationNumber = text(t.declarationNumber, 60);
    if (t.declarationDate !== undefined && t.declarationDate !== null && t.declarationDate !== '') out.declarationDate = parseDate(t.declarationDate, 'Declaration date');
  }
  return out;
}

// Bill lines priced in the foreign currency → NPR at the bill's rate.
// Each line is converted as a whole (not unit price × qty) so the NPR total
// matches the invoice; unitPrice keeps the NPR unit price for display.
export function toNprItems<T extends { quantity: number; unitPrice: number; discountAmount: number; lineTotal: number }>(items: T[], rate: number) {
  let subtotal = 0;
  let discountTotal = 0;
  let foreignTotal = 0;
  const converted = items.map((i) => {
    const gross = round2((i.lineTotal + i.discountAmount) * rate);
    const discountAmount = round2(i.discountAmount * rate);
    subtotal += gross;
    discountTotal += discountAmount;
    foreignTotal += i.lineTotal;
    return { ...i, foreignUnitPrice: i.unitPrice, unitPrice: round2(i.unitPrice * rate), discountAmount, lineTotal: round2(gross - discountAmount) };
  });
  return { items: converted, subtotal: round2(subtotal), discountTotal: round2(discountTotal), foreignTotal: round2(foreignTotal) };
}

// Landed cost: duty, freight, insurance and fees shared over the lines by
// value; per unit = (line + its share) ÷ qty. Lines worth 0 share nothing.
export function landedUnitCosts(items: { quantity: number; lineTotal: number }[], extra: number): (number | null)[] {
  const base = items.reduce((s, i) => s + i.lineTotal, 0);
  return items.map((i) => {
    if (!(i.quantity > 0)) return null;
    const share = base > 0 ? (extra * i.lineTotal) / base : 0;
    return round2((i.lineTotal + share) / i.quantity);
  });
}

// A payment on a FLOATING-rate foreign bill: `foreignAmount` paid at today's
// `exchangeRate`. It clears foreignAmount × the bill's rate of what is owed
// (all of it when it pays off the rest); the cash that moved differs by the
// exchange gain / loss (diff = cash − settles).
export function forexSettle(dueNpr: number, billRate: number, fx: { foreignAmount: number; exchangeRate: number }, currency: string) {
  const foreignDue = round2(dueNpr / billRate);
  if (dueNpr <= 0.005) throw new BadRequestException('This bill is already fully paid');
  if (fx.foreignAmount > foreignDue + 0.005) {
    throw new BadRequestException(`Payment is more than the amount due (${currency} ${foreignDue})`);
  }
  const settles = fx.foreignAmount >= foreignDue - 0.005 ? round2(dueNpr) : round2(fx.foreignAmount * billRate);
  const cash = round2(fx.foreignAmount * fx.exchangeRate);
  return { settles, cash, diff: round2(cash - settles) };
}
