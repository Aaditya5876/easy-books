import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { CreateBankAccountDTO, UpdateBankAccountDTO } from '@easy-books/shared';
import { LedgerPostingService, bankLedgerName } from './ledger-posting.service';

type Tx = Prisma.TransactionClient;

// A company's bank / wallet accounts. Each has its own ledger account; its
// balance is that ledger balance (opening balance + everything paid in and
// out through it), so Settings, the Dashboard and the Ledger show one number.
@Injectable()
export class BankAccountServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
  ) {}

  async findAll(companyId: string) {
    const banks = await this.prisma.bankAccount.findMany({ where: { companyId }, select: { id: true, ledgerAccountId: true } });
    // Accounts saved before banks had their own ledger account get one now.
    for (const b of banks.filter((x) => !x.ledgerAccountId)) {
      await this.prisma.$transaction((tx) => this.ledgerPosting.ensureBankLedgerTx(tx, companyId, b.id));
    }
    const rows = await this.prisma.bankAccount.findMany({
      where: { companyId }, orderBy: { createdAt: 'desc' },
      include: { ledgerAccount: { select: { currentBalance: true } } },
    });
    return rows.map(withLedgerBalance);
  }

  async findOne(id: string, companyId: string) {
    const bank = await this.prisma.bankAccount.findFirst({ where: { id, companyId }, select: { id: true, ledgerAccountId: true } });
    if (!bank) return null;
    if (!bank.ledgerAccountId) await this.prisma.$transaction((tx) => this.ledgerPosting.ensureBankLedgerTx(tx, companyId, id));
    const row = await this.prisma.bankAccount.findUnique({ where: { id }, include: { ledgerAccount: { select: { currentBalance: true } } } });
    return row ? withLedgerBalance(row) : null;
  }

  async create(dto: CreateBankAccountDTO) {
    const { openingBalance, currentBalance, ...rest } = dto as CreateBankAccountDTO & { openingBalance?: number; currentBalance?: number };
    const opening = Number(openingBalance ?? currentBalance ?? 0) || 0;
    const id = await this.prisma.$transaction(async (tx) => {
      const bank = await tx.bankAccount.create({ data: { ...(rest as any), openingBalance: opening, currentBalance: opening } });
      await this.ledgerPosting.ensureBankLedgerTx(tx, dto.companyId, bank.id);
      return bank.id;
    });
    return this.findOne(id, dto.companyId);
  }

  async update(id: string, companyId: string, dto: UpdateBankAccountDTO) {
    const record = await this.prisma.bankAccount.findFirst({ where: { id, companyId } });
    if (!record) throw new NotFoundException('Bank account not found');
    const { openingBalance, currentBalance, ...rest } = dto as UpdateBankAccountDTO & { openingBalance?: number; currentBalance?: number };
    const newOpening = openingBalance ?? currentBalance;
    await this.prisma.$transaction(async (tx) => {
      const ledgerAccountId = await this.ledgerPosting.ensureBankLedgerTx(tx, companyId, id);
      const updated = await tx.bankAccount.update({
        where: { id },
        data: { ...(rest as any), ...(newOpening !== undefined ? { openingBalance: newOpening } : {}) },
      });
      // Renamed: its ledger account follows.
      await tx.ledgerAccount.update({ where: { id: ledgerAccountId }, data: { accountName: bankLedgerName(updated) } });
      if (newOpening !== undefined && Number(newOpening) !== Number(record.openingBalance)) {
        await this.ledgerPosting.postBankOpeningTx(tx, companyId, { id, ledgerAccountId, name: bankLedgerName(updated), openingBalance: Number(newOpening), date: record.createdAt });
      }
      await this.syncBalanceTx(tx, id, ledgerAccountId);
    });
    return this.findOne(id, companyId);
  }

  // Only an account nothing has gone through can be deleted (its opening
  // balance comes back out of the books); otherwise its history would be lost.
  async remove(id: string, companyId: string) {
    const record = await this.prisma.bankAccount.findFirst({ where: { id, companyId } });
    if (!record) throw new NotFoundException('Bank account not found');
    const [payments, cheques, transactions, entries] = await Promise.all([
      this.prisma.payment.count({ where: { companyId, bankAccountId: id } }),
      this.prisma.cheque.count({ where: { companyId, bankAccountId: id } }),
      this.prisma.transaction.count({ where: { companyId, bankAccountId: id } }),
      record.ledgerAccountId
        ? this.prisma.ledgerEntry.count({ where: { companyId, accountId: record.ledgerAccountId, NOT: { referenceType: 'BANK_OPENING' } } })
        : Promise.resolve(0),
    ]);
    if (payments + cheques + transactions + entries > 0) {
      throw new BadRequestException(`Can't delete ${record.bankName}: money has gone through it. You can still edit its details.`);
    }
    return this.prisma.$transaction(async (tx) => {
      await this.ledgerPosting.reverseEntriesTx(tx, companyId, 'BANK_OPENING', id);
      const deleted = await tx.bankAccount.delete({ where: { id } });
      if (record.ledgerAccountId) await tx.ledgerAccount.delete({ where: { id: record.ledgerAccountId } });
      return deleted;
    });
  }

  private async syncBalanceTx(tx: Tx, id: string, ledgerAccountId: string) {
    const ledger = await tx.ledgerAccount.findUnique({ where: { id: ledgerAccountId }, select: { currentBalance: true } });
    await tx.bankAccount.update({ where: { id }, data: { currentBalance: ledger?.currentBalance ?? 0 } });
  }
}

// The balance shown is the ledger's.
function withLedgerBalance<T extends { currentBalance: unknown; ledgerAccount: { currentBalance: unknown } | null }>(row: T) {
  const { ledgerAccount, ...bank } = row;
  return { ...bank, currentBalance: ledgerAccount ? Number(ledgerAccount.currentBalance) : Number(row.currentBalance) };
}
