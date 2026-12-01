import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { adToBs, netOfReturns } from '@easy-books/shared';
import { billStatus, round2 } from './bill-payment';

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
    referenceType: 'SALES_ORDER' | 'PURCHASE_ORDER'; referenceId: string; billNumber: string;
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

// A cheque bounced or was cancelled: the payment it made never happened.
// Its ledger entries come out, and the bill is owed again (paid and TDS kept
// back go down, status follows the money).
export async function undoPaymentTx(
  tx: Tx,
  companyId: string,
  paymentId: string,
  reverseEntriesTx: (tx: Tx, companyId: string, referenceType: string, referenceId: string) => Promise<void>,
) {
  const payment = await tx.payment.findFirst({ where: { id: paymentId, companyId } });
  if (!payment) throw new BadRequestException('The payment for this cheque was not found');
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
  await reverseEntriesTx(tx, companyId, 'PAYMENT', payment.id);
  await tx.payment.delete({ where: { id: payment.id } });
}
