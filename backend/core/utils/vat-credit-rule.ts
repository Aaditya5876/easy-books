import { Prisma } from '@prisma/client';
import { PrismaService } from '../db/psql/prisma.client';

// The 180-day input VAT rule (VAT Act s.17(9)) on purchase bills — what the
// nightly job, the reminders and the dashboard share. The deadline itself is
// worked out by vatCreditDeadline() in @easy-books/shared when the bill is saved.

type Db = Prisma.TransactionClient | PrismaService;

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const EPS = 0.005;

// Bills still open to the rule: a VAT claim deadline, credit not yet taken
// back, and not cancelled (a cancelled bill is soft-deleted too).
export const OPEN_TO_RULE = { deletedAt: null, vatCreditDeadline: { not: null }, vatCreditReversedAt: null } as const;

export const BILL_SELECT = {
  id: true, companyId: true, orderNumber: true, vendorId: true, vendorName: true, vatCreditDeadline: true, vatCreditReminder: true,
  totalAmount: true, vatAmount: true, returnedVat: true, returnedAmount: true, paidAmount: true, tdsAmount: true, tdsWithheld: true,
} as const;

export type RuleBill = Prisma.PurchaseOrderGetPayload<{ select: typeof BILL_SELECT }>;

// VAT on the bill still claimed: its VAT less what debit notes took off.
export const vatLeft = (b: { vatAmount: unknown; returnedVat: unknown }) => r2(Number(b.vatAmount) - Number(b.returnedVat));

// Money still owed on the bill today (cash still to pay + TDS still to keep back).
export const dueNow = (b: RuleBill) =>
  r2(Number(b.totalAmount) - Number(b.returnedAmount) - Number(b.paidAmount) - (Number(b.tdsAmount) - Number(b.tdsWithheld)));

// Was the bill paid in full by the end of `deadline`? Counts payments (cash +
// TDS kept back) and debit notes dated on or before it. A payment later undone
// (bounced cheque) and a cancelled note don't count. Paying after the deadline
// never counts — the rule gives no credit back for late payment.
export async function settledByDeadline(db: Db, bill: { id: string; totalAmount: unknown }, deadline: Date): Promise<boolean> {
  const [paid, returned] = await Promise.all([
    db.payment.aggregate({
      where: { purchaseOrderId: bill.id, voidedAt: null, dateAd: { lte: deadline } },
      _sum: { amount: true, tdsAmount: true },
    }),
    db.debitNote.aggregate({
      where: { purchaseOrderId: bill.id, status: { notIn: ['CANCELLED', 'CLOSED'] }, dateAd: { lte: deadline } },
      _sum: { amount: true },
    }),
  ]);
  const cleared = Number(paid._sum.amount ?? 0) + Number(paid._sum.tdsAmount ?? 0) + Number(returned._sum.amount ?? 0);
  return r2(Number(bill.totalAmount) - cleared) <= EPS;
}

// Reminder stage before the deadline: 30 / 15 / 7 days (last day included), else none.
export function vatReminderStage(daysLeft: number): '30' | '15' | '7' | null {
  if (daysLeft < 0) return null;
  return daysLeft <= 7 ? '7' : daysLeft <= 15 ? '15' : daysLeft <= 30 ? '30' : null;
}
export const VAT_REMINDER_RANK: Record<string, number> = { '30': 1, '15': 2, '7': 3 };

export const addDay = (d: Date, n = 1) => {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x;
};
