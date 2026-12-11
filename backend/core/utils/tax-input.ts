import { BadRequestException } from '@nestjs/common';
import { TDS_MAX_RATE, netOfReturns, tdsForPayment } from '@easy-books/shared';
import { parseMethod, BillPaymentMethod, round2 } from './bill-payment';

// `tdsRate` on a new bill: a % between 0 and TDS_MAX_RATE. Missing / '' = no TDS.
export function parseTdsRate(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return 0;
  const rate = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(rate) || rate < 0 || rate > TDS_MAX_RATE) {
    throw new BadRequestException(`TDS rate must be a percentage between 0 and ${TDS_MAX_RATE}`);
  }
  return round2(rate);
}

export interface CustomsInput {
  duty: number;
  vat: number;
  declarationNumber?: string;
  paymentMethod: BillPaymentMethod;
  // Which company bank paid customs (not for cash); the only one when not given.
  bankAccountId?: string;
}

// `customs` on an import purchase: duty and VAT paid at customs (from the
// customs declaration). Missing, or both 0 = not an import.
export function parseCustoms(raw: unknown): CustomsInput | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object') throw new BadRequestException('Invalid customs details');
  const c = raw as Record<string, unknown>;
  const money = (v: unknown, label: string) => {
    if (v === undefined || v === null || v === '') return 0;
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    if (!Number.isFinite(n) || n < 0) throw new BadRequestException(`${label} must be 0 or more`);
    return round2(n);
  };
  const duty = money(c.duty, 'Customs duty');
  const vat = money(c.vat, 'Customs VAT');
  if (duty === 0 && vat === 0) return null;
  const declarationNumber = typeof c.declarationNumber === 'string' && c.declarationNumber.trim() ? c.declarationNumber.trim() : undefined;
  const bankAccountId = typeof c.bankAccountId === 'string' && c.bankAccountId.trim() ? c.bankAccountId.trim() : undefined;
  return { duty, vat, declarationNumber, paymentMethod: parseMethod(c.paymentMethod), bankAccountId };
}

// The TDS a payment of `cash` keeps back on a bill (shared rule), with the
// rule's message as a 400.
export function tdsForBillPayment(
  bill: { totalAmount: unknown; vatAmount: unknown; tdsRate: unknown; paidAmount: unknown; tdsWithheld: unknown; returnedAmount?: unknown; returnedVat?: unknown },
  cash: number,
) {
  try {
    // What is left of the bill after credit / debit notes.
    const net = netOfReturns(bill);
    return tdsForPayment({
      totalAmount: net.totalAmount, vatAmount: net.vatAmount, tdsRate: Number(bill.tdsRate),
      settled: Number(bill.paidAmount), tdsWithheld: Number(bill.tdsWithheld),
    }, cash);
  } catch (e) {
    throw new BadRequestException((e as Error).message);
  }
}
