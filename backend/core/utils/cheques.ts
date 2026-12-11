import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { adToBs, netOfReturns } from '@easy-books/shared';
import { billStatus, round2 } from './bill-payment';
import { nepalToday } from './nepal-time';

type Tx = Prisma.TransactionClient;

// A bill paid (or received) by cheque: the cheque is tracked until it clears.
// Until then the money sits in "Cheques in Hand" (a customer's cheque) or
// "Cheques Issued (not cleared)" (ours); clearing moves it into the bank.
export async function recordPaymentChequeTx(
  tx: Tx,
  companyId: string,
  c: {
    paymentId: string; received: boolean; chequeNumber: string; partyName: string; amount: number;
    chequeDate: Date; issueDate: Date; bankAccountId: string | null;
    // PARTY_PAYMENT: one cheque for a Transactions payment over several bills (referenceId = groupId).
    referenceType: 'SALES_ORDER' | 'PURCHASE_ORDER' | 'PARTY_PAYMENT'; referenceId: string; billNumber: string;
  },
) {
  // A cheque is valid for months, not years: a date far off is a typing mistake.
  const days = Math.abs(c.chequeDate.getTime() - c.issueDate.getTime()) / 86_400_000;
  if (days > 366) throw new BadRequestException('Cheque date must be within a year of the payment date');
  return tx.cheque.create({
    data: {
      companyId,
      chequeNumber: c.chequeNumber,
      partyName: c.partyName,
      amount: c.amount,
      dateAd: c.chequeDate,
      dateBs: adToBs(c.chequeDate),
      issueDate: c.issueDate,
      isReceivable: c.received,
      bankAccountId: c.bankAccountId,
      paymentId: c.paymentId,
      referenceType: c.referenceType,
      referenceId: c.referenceId,
      notes: `${c.received ? 'Received for' : 'Paid for'} ${c.billNumber}`,
      status: 'ISSUED',
    },
  });
}

// Takes a payment back off its bill: paid and TDS kept back go down, the
// status follows the money. A payment with no bill (opening balance) has nothing to change.
export async function unsettleBillTx(
  tx: Tx,
  payment: { amount: unknown; tdsAmount: unknown; salesOrderId: string | null; purchaseOrderId: string | null },
) {
  const settled = round2(Number(payment.amount) + Number(payment.tdsAmount));
  const select = { paidAmount: true, tdsWithheld: true, totalAmount: true, vatAmount: true, returnedAmount: true, returnedVat: true } as const;
  const adjust = (o: { paidAmount: unknown; tdsWithheld: unknown; totalAmount: unknown; vatAmount: unknown; returnedAmount: unknown; returnedVat: unknown }) => {
    const paid = round2(Math.max(0, Number(o.paidAmount) - settled));
    return {
      paidAmount: paid,
      tdsWithheld: round2(Math.max(0, Number(o.tdsWithheld) - Number(payment.tdsAmount))),
      status: billStatus(paid, netOfReturns(o).totalAmount),
    };
  };
  if (payment.salesOrderId) {
    const o = await tx.salesOrder.update({ where: { id: payment.salesOrderId }, data: { updatedAt: new Date() }, select });
    await tx.salesOrder.update({ where: { id: payment.salesOrderId }, data: adjust(o) });
  } else if (payment.purchaseOrderId) {
    const o = await tx.purchaseOrder.update({ where: { id: payment.purchaseOrderId }, data: { updatedAt: new Date() }, select });
    await tx.purchaseOrder.update({ where: { id: payment.purchaseOrderId }, data: adjust(o) });
  }
}

// A cheque bounced or was cancelled: the payment it made is undone. The bill
// is owed again (paid and TDS kept back go down, status follows the money);
// the payment stays on record, marked void, and its ledger entries are
// reversed on that day (voidEntriesTx) instead of being deleted.
export async function undoPaymentTx(
  tx: Tx,
  companyId: string,
  paymentId: string,
  voidEntriesTx: (tx: Tx, companyId: string, paymentId: string, date: Date) => Promise<void>,
) {
  const payment = await tx.payment.findFirst({ where: { id: paymentId, companyId } });
  if (!payment) throw new BadRequestException('The payment for this cheque was not found');
  if (payment.voidedAt) throw new BadRequestException('This payment has already been undone');
  await unsettleBillTx(tx, payment);
  // Booked on today's Nepal date; voidedAt keeps the moment it happened.
  const now = new Date();
  await voidEntriesTx(tx, companyId, payment.id, nepalToday(now));
  await tx.payment.update({ where: { id: payment.id }, data: { voidedAt: now } });
}

// The cheque behind a payment bounced / was cancelled. A Transactions payment
// spread over several bills (same groupId) was one cheque, so all of it is undone.
export async function undoChequePaymentsTx(
  tx: Tx,
  companyId: string,
  paymentId: string,
  voidEntriesTx: (tx: Tx, companyId: string, paymentId: string, date: Date) => Promise<void>,
) {
  const payment = await tx.payment.findFirst({ where: { id: paymentId, companyId }, select: { groupId: true } });
  const ids = payment?.groupId
    ? (await tx.payment.findMany({ where: { companyId, groupId: payment.groupId, voidedAt: null }, select: { id: true }, orderBy: { createdAt: 'asc' } })).map((p) => p.id)
    : [paymentId];
  for (const id of ids) await undoPaymentTx(tx, companyId, id, voidEntriesTx);
}

// A cheque can't be deposited, cleared or bounced before the date written on
// it — the bank won't pay it. `today` is the Nepal date (YYYY-MM-DD).
export function assertChequeDue(cheque: { chequeNumber: string; dateAd: Date; dateBs: string | null }, today: string) {
  const due = cheque.dateAd.toISOString().slice(0, 10);
  if (today < due) {
    throw new BadRequestException(`Cheque #${cheque.chequeNumber} is dated ${cheque.dateBs ?? due} (${due}). The bank won't pay it before then, so it can't be deposited, cleared or bounced yet.`);
  }
}
