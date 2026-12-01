import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { LedgerPostingService } from './ledger-posting.service';
import { TransactionServiceImpl } from './transaction.service.impl';
import { undoPaymentTx } from '../../../core/utils/cheques';

// Cheques come from money that moved by cheque — a bill payment ("Receive /
// Record Payment" or "Paid now" by Cheque) or a Transaction. Received ones go
// In hand (ISSUED) → Deposited → Cleared (money in the bank); ours go Issued →
// Cleared (money out of the bank). Bounced / Cancelled undo the payment: the
// bill is owed again.
@Injectable()
export class ChequeServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly transactionService: TransactionServiceImpl,
  ) {}

  async findAll(companyId: string, filters?: { status?: string; isReceivable?: boolean; bankAccountId?: string }) {
    return this.prisma.cheque.findMany({
      where: {
        companyId,
        ...(filters?.status ? { status: filters.status as any } : {}),
        ...(filters?.isReceivable !== undefined ? { isReceivable: filters.isReceivable } : {}),
        ...(filters?.bankAccountId ? { bankAccountId: filters.bankAccountId } : {}),
      },
      include: { bankAccount: { select: { id: true, bankName: true, accountNumber: true } } },
      orderBy: [{ dateAd: 'asc' }, { createdAt: 'asc' }],
    });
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
    const validTransitions: Record<string, string[]> = cheque.isReceivable
      ? { ISSUED: ['DEPOSITED', 'CLEARED', 'BOUNCED', 'CANCELLED'], DEPOSITED: ['CLEARED', 'BOUNCED'], BOUNCED: cheque.paymentId ? [] : ['DEPOSITED', 'CANCELLED'] }
      : { ISSUED: ['CLEARED', 'BOUNCED', 'CANCELLED'], DEPOSITED: ['CLEARED', 'BOUNCED'], BOUNCED: cheque.paymentId ? [] : ['DEPOSITED', 'CANCELLED'] };
    if (!validTransitions[cheque.status]?.includes(status)) {
      throw new BadRequestException(`A ${cheque.status.toLowerCase()} cheque can't be marked ${status.toLowerCase()}`);
    }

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
            received: cheque.isReceivable, bankAccountId, date: new Date(),
          });
        }
        if ((status === 'BOUNCED' || status === 'CANCELLED') && cheque.paymentId) {
          await undoPaymentTx(tx, companyId, cheque.paymentId, (t, c, rt, ri) => this.ledgerPosting.reverseEntriesTx(t, c, rt, ri));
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
