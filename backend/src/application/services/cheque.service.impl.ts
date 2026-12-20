import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { LedgerPostingService } from './ledger-posting.service';
import { TransactionServiceImpl } from './transaction.service.impl';
import { undoChequePaymentsTx, assertChequeDue } from '../../../core/utils/cheques';
import { nepalDateKey } from '../../../core/utils/nepal-time';
import { nepalDay } from '../../../core/utils/bills-due';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import { filesByReference, memoFiles, syncChequeMemoTx } from '../../../core/utils/memo-filing';

// Cheques come from money that moved by cheque — a bill payment ("Receive /
// Record Payment" or "Paid now" by Cheque) or a Transaction. Received ones go
// In hand (ISSUED) → Deposited → Cleared (money in the bank); ours go Issued →
// Cleared (money out of the bank). Bounced / Cancelled undo the payment: the
// bill is owed again. Nothing but Cancel can happen before the cheque's date
// (the bank won't pay it), and a customer's cheque only bounces once deposited.
@Injectable()
export class ChequeServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly transactionService: TransactionServiceImpl,
  ) {}

  // Each cheque with its files (📎): `chequeFiles` = the cheque's own photo
  // (Memo → Supporting Documents), `files` = those plus the proof given with
  // the payment it came from.
  async findAll(companyId: string, filters?: { status?: string; isReceivable?: boolean; bankAccountId?: string }) {
    const cheques = await this.prisma.cheque.findMany({
      where: {
        companyId,
        ...(filters?.status ? { status: filters.status as any } : {}),
        ...(filters?.isReceivable !== undefined ? { isReceivable: filters.isReceivable } : {}),
        ...(filters?.bankAccountId ? { bankAccountId: filters.bankAccountId } : {}),
      },
      include: {
        bankAccount: { select: { id: true, bankName: true, accountNumber: true } },
        payment: { select: { attachments: true } },
      },
      orderBy: [{ dateAd: 'asc' }, { createdAt: 'asc' }],
    });
    const photos = await filesByReference(this.prisma, companyId, { category: 'supporting_doc', docType: 'cheque' }, cheques.map((c) => c.id));
    return cheques.map(({ payment, ...c }) => {
      const chequeFiles = photos.get(c.id) ?? [];
      const proof = payment ? memoFiles({ attachments: payment.attachments }) : [];
      return { ...c, chequeFiles, files: [...chequeFiles, ...proof.filter((f) => !chequeFiles.includes(f))] };
    });
  }

  // The cheque's photo (front / back): the set sent replaces the old one; [] removes it.
  // Filed in Memo → Supporting Documents (Cheque).
  async setAttachments(id: string, companyId: string, attachments: unknown) {
    const cheque = await this.prisma.cheque.findFirst({ where: { id, companyId } });
    if (!cheque) throw new NotFoundException('Cheque not found');
    const files = billAttachmentUrls(companyId, attachments ?? []);
    await this.prisma.$transaction((tx) => syncChequeMemoTx(tx, companyId, cheque, files));
    return { ...cheque, chequeFiles: files };
  }

  async findById(id: string, companyId: string) {
    const cheque = await this.prisma.cheque.findFirst({ where: { id, companyId } });
    if (!cheque) throw new NotFoundException('Cheque not found');
    return cheque;
  }

  // A cheque on its own (not tied to a bill or a transaction) had no party or
  // bill to settle, so it is no longer made by hand.
  async create(): Promise<never> {
    throw new BadRequestException('Record a cheque by paying a bill by Cheque (Purchase → Record Payment, Sales → Receive Payment) or from Transactions');
  }

  async updateStatus(id: string, companyId: string, status: string, opts: { notes?: string; bankAccountId?: string } = {}) {
    const cheque = await this.prisma.cheque.findFirst({ where: { id, companyId } });
    if (!cheque) throw new NotFoundException('Cheque not found');

    // Our own cheque is never "deposited" — it is cashed by the vendor (Cleared).
    // A bill's cheque that bounced is finished: the bill is owed again and a new
    // payment is recorded for whatever comes next.
    const forBill = !!cheque.paymentId || cheque.referenceType === 'SALES_ORDER' || cheque.referenceType === 'PURCHASE_ORDER';
    const afterBounce = forBill ? [] : ['DEPOSITED', 'CANCELLED'];
    const validTransitions: Record<string, string[]> = cheque.isReceivable
      ? { ISSUED: ['DEPOSITED', 'CLEARED', 'CANCELLED'], DEPOSITED: ['CLEARED', 'BOUNCED'], BOUNCED: afterBounce }
      : { ISSUED: ['CLEARED', 'BOUNCED', 'CANCELLED'], DEPOSITED: ['CLEARED', 'BOUNCED'], BOUNCED: afterBounce };
    if (!validTransitions[cheque.status]?.includes(status)) {
      if (cheque.isReceivable && cheque.status === 'ISSUED' && status === 'BOUNCED') {
        throw new BadRequestException('Deposit the cheque first — it bounces when the bank refuses it. If the customer took it back, cancel it.');
      }
      throw new BadRequestException(`A ${cheque.status.toLowerCase()} cheque can't be marked ${status.toLowerCase()}`);
    }
    if (status === 'DEPOSITED' || status === 'CLEARED' || status === 'BOUNCED') assertChequeDue(cheque, nepalDateKey());

    const notes = opts.notes ? { notes: opts.notes } : {};

    // ── A bill payment's cheque ──
    if (cheque.paymentId || cheque.referenceType === 'SALES_ORDER' || cheque.referenceType === 'PURCHASE_ORDER') {
      return this.prisma.$transaction(async (tx) => {
        // Which bank the money goes into / comes out of.
        const needsBank = status === 'DEPOSITED' || status === 'CLEARED';
        const bankAccountId = needsBank
          ? await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, opts.bankAccountId ?? cheque.bankAccountId, 'CHEQUE')
          : cheque.bankAccountId;
        if (status === 'CLEARED') {
          await this.ledgerPosting.postChequeClearTx(tx, companyId, {
            id: cheque.id, number: cheque.chequeNumber, partyName: cheque.partyName, amount: Number(cheque.amount),
            received: cheque.isReceivable, bankAccountId, date: nepalDay(),
          });
        }
        if ((status === 'BOUNCED' || status === 'CANCELLED') && cheque.paymentId) {
          const what = `Cheque #${cheque.chequeNumber} ${status === 'BOUNCED' ? 'bounced' : 'cancelled'} — ${cheque.partyName}`;
          await undoChequePaymentsTx(tx, companyId, cheque.paymentId, (t, c, pid, date) => this.ledgerPosting.voidPaymentTx(t, c, pid, date, what));
        }
        return tx.cheque.update({
          where: { id },
          data: {
            status: status as any, bankAccountId, ...notes,
            ...(status === 'CLEARED' ? { clearedAt: new Date() } : {}),
            ...(status === 'BOUNCED' ? { bouncedAt: new Date() } : {}),
          },
        });
      });
    }

    const chequeUpdateData = {
      status: status as any,
      ...(status === 'CLEARED' ? { clearedAt: new Date() } : {}),
      ...(status === 'BOUNCED' ? { bouncedAt: new Date() } : {}),
      ...(opts.bankAccountId ? { bankAccountId: opts.bankAccountId } : {}),
      ...notes,
    };

    // ── A Transaction's cheque: the transaction's status drives the ledger ──
    if (cheque.referenceType === 'TRANSACTION' && cheque.referenceId) {
      const updated = await this.prisma.cheque.update({ where: { id }, data: chequeUpdateData });
      if (status === 'CLEARED') await this.transactionService.update(cheque.referenceId, companyId, { status: 'COMPLETED' });
      if (status === 'CANCELLED') await this.transactionService.update(cheque.referenceId, companyId, { status: 'CANCELLED' });
      return updated;
    }

    // ── An old stand-alone cheque (made before cheques came from payments) ──
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.cheque.update({ where: { id }, data: chequeUpdateData });
      if (status === 'CLEARED') await this.ledgerPosting.postChequeClearedTx(tx, companyId, id);
      return updated;
    });
  }
}
