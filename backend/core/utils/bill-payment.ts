import { BadRequestException } from '@nestjs/common';

// Payments against a purchase or sales bill. CASH posts to "Cash in Hand";
// every other method is money through the bank and posts to "Bank Account"
// (see LedgerPostingService.postPaymentMade / postPaymentReceived).
export const BILL_PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER', 'CHEQUE', 'QR'] as const;
export type BillPaymentMethod = (typeof BILL_PAYMENT_METHODS)[number];

export interface BillPayment {
  amount: number;
  paymentMethod: BillPaymentMethod;
  dateAd: Date;
  referenceNumber?: string; // cheque no. for a cheque
  notes?: string;
  bankAccountId?: string; // which company bank / wallet (bank transfer, QR, cheque)
  chequeDate?: Date; // date written on a cheque (later than today = post-dated)
  // A foreign bill at a FLOATING rate: how much of its currency was paid and
  // that day's rate (amount is then worked out from them by the bill).
  fx?: { foreignAmount: number; exchangeRate: number };
  // Payment proof (QR screenshot, cheque photo…), already checked with
  // billAttachmentUrls by the service (it needs the company).
  attachments?: string[];
}

// What the bill form chose: udharo (nothing paid yet), paid in full, or part paid.
export type PayNow =
  | { type: 'CREDIT' }
  | { type: 'FULL'; paymentMethod: BillPaymentMethod; referenceNumber?: string; bankAccountId?: string; chequeDate?: Date }
  | { type: 'PARTIAL'; amount: number; paymentMethod: BillPaymentMethod; referenceNumber?: string; bankAccountId?: string; chequeDate?: Date };

const EPSILON = 0.005;
export const round2 = (v: number) => Math.round(v * 100) / 100;

export function parseAmount(raw: unknown): number {
  const amount = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('Payment amount must be more than 0');
  return round2(amount);
}

export function parseMethod(raw: unknown): BillPaymentMethod {
  if (typeof raw !== 'string' || !(BILL_PAYMENT_METHODS as readonly string[]).includes(raw)) {
    throw new BadRequestException(`Payment method must be one of ${BILL_PAYMENT_METHODS.join(', ')}`);
  }
  return raw as BillPaymentMethod;
}

export function parseDate(raw: unknown, label = 'Payment date'): Date {
  const date = typeof raw === 'string' && raw.trim() !== '' ? new Date(raw) : raw instanceof Date ? raw : null;
  if (!date || Number.isNaN(date.getTime())) throw new BadRequestException(`${label} is required`);
  return date;
}

const optionalText = (raw: unknown) => (typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : undefined);
const optionalDate = (raw: unknown, label: string) => (raw === undefined || raw === null || raw === '' ? undefined : parseDate(raw, label));

// Bank and cheque details of a payment. A cheque needs its number.
function moneyDetails(method: BillPaymentMethod, p: Record<string, unknown>) {
  const referenceNumber = optionalText(p.referenceNumber);
  if (method === 'CHEQUE' && !referenceNumber) throw new BadRequestException('Cheque number is required');
  return {
    referenceNumber,
    bankAccountId: method === 'CASH' ? undefined : optionalText(p.bankAccountId),
    chequeDate: method === 'CHEQUE' ? optionalDate(p.chequeDate, 'Cheque date') : undefined,
  };
}

// Body of POST /purchases/:id/payment and /sales/:id/payment. A floating-rate
// foreign bill is paid with foreignAmount + exchangeRate (amount = their product).
export function parseBillPayment(dto: Record<string, unknown>): BillPayment {
  const paymentMethod = parseMethod(dto.paymentMethod);
  const hasFx = dto.foreignAmount !== undefined && dto.foreignAmount !== null && dto.foreignAmount !== '';
  let fx: BillPayment['fx'];
  if (hasFx) {
    const foreignAmount = parseAmount(dto.foreignAmount);
    const rate = typeof dto.exchangeRate === 'number' ? dto.exchangeRate : typeof dto.exchangeRate === 'string' && dto.exchangeRate.trim() !== '' ? Number(dto.exchangeRate) : NaN;
    if (!Number.isFinite(rate) || rate <= 0 || rate > 100_000) throw new BadRequestException("Enter the day's exchange rate");
    fx = { foreignAmount, exchangeRate: Math.round(rate * 10_000) / 10_000 };
  }
  return {
    amount: fx ? round2(fx.foreignAmount * fx.exchangeRate) : parseAmount(dto.amount),
    ...(fx ? { fx } : {}),
    paymentMethod,
    dateAd: parseDate(dto.dateAd),
    notes: optionalText(dto.notes),
    ...moneyDetails(paymentMethod, dto),
  };
}

// `payment` on a new bill. Missing = udharo, the same as before this option existed.
export function parsePayNow(raw: unknown): PayNow {
  if (raw === undefined || raw === null) return { type: 'CREDIT' };
  if (typeof raw !== 'object') throw new BadRequestException('Invalid payment choice');
  const p = raw as Record<string, unknown>;
  switch (p.type) {
    case 'CREDIT':
      return { type: 'CREDIT' };
    case 'FULL': {
      const paymentMethod = parseMethod(p.paymentMethod);
      return { type: 'FULL', paymentMethod, ...moneyDetails(paymentMethod, p) };
    }
    case 'PARTIAL': {
      const paymentMethod = parseMethod(p.paymentMethod);
      return { type: 'PARTIAL', amount: parseAmount(p.amount), paymentMethod, ...moneyDetails(paymentMethod, p) };
    }
    default:
      throw new BadRequestException('Payment must be CREDIT (udharo), FULL or PARTIAL');
  }
}

// How much of a new bill is paid on the spot (0 for udharo).
export function payNowAmount(payNow: PayNow, totalAmount: number): number {
  if (payNow.type === 'CREDIT') return 0;
  if (payNow.type === 'FULL') return round2(totalAmount);
  if (payNow.amount > totalAmount + EPSILON) {
    throw new BadRequestException(`Amount paid (${payNow.amount}) is more than the bill total (${round2(totalAmount)})`);
  }
  return payNow.amount;
}

// Status always follows the money: nothing paid → PENDING, some → PARTIALLY_PAID, all → COMPLETED.
export function billStatus(paid: number, total: number): 'PENDING' | 'PARTIALLY_PAID' | 'COMPLETED' {
  if (paid <= EPSILON) return 'PENDING';
  return paid >= total - EPSILON ? 'COMPLETED' : 'PARTIALLY_PAID';
}

export function assertWithinDue(alreadyPaid: number, amount: number, total: number) {
  const due = round2(total - alreadyPaid);
  if (alreadyPaid + amount > total + EPSILON) {
    throw new BadRequestException(due <= EPSILON ? 'This bill is already fully paid' : `Payment is more than the amount due (${due})`);
  }
}
