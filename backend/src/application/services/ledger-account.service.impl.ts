import { Injectable, NotFoundException, BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { CreateLedgerAccountDTO, UpdateLedgerAccountDTO, defaultCostBehavior } from '@easy-books/shared';
import * as bcrypt from 'bcrypt';
import { Prisma } from '@prisma/client';
import { LedgerPostingService } from './ledger-posting.service';
import { nepalToday } from '../../../core/utils/nepal-time';

const OPENING_EQUITY = 'Opening Balance Equity';
const DEBIT_NORMAL = new Set(['ASSET', 'EXPENSE']);

@Injectable()
export class LedgerAccountServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
  ) {}

  // Entries on the account other than its own opening balance.
  private usedBy(id: string) {
    return this.prisma.ledgerEntry.count({ where: { accountId: id, NOT: { referenceType: 'ACCOUNT_OPENING' } } });
  }

  // Money already in an account when the books start is booked against
  // Opening Balance Equity (like a bank's opening balance), so the Balance
  // Sheet still balances:  asset  DR account / CR Opening Balance Equity,
  // liability / equity  DR Opening Balance Equity / CR account. A negative
  // amount books the other way round. It is dated the day the account was made.
  private async postOpeningTx(
    tx: Prisma.TransactionClient,
    account: { id: string; companyId: string; accountName: string; accountType: string; createdAt: Date },
    amount: number,
  ) {
    await this.ledgerPosting.reverseEntriesTx(tx, account.companyId, 'ACCOUNT_OPENING', account.id);
    const value = Math.round(amount * 100) / 100;
    if (Math.abs(value) < 0.005) return;
    if (account.accountType === 'INCOME' || account.accountType === 'EXPENSE') {
      throw new BadRequestException('Income and expense accounts start at zero — they have no opening balance.');
    }
    if (account.accountName === OPENING_EQUITY) throw new BadRequestException('Opening Balance Equity has no opening balance of its own.');
    const equity = await this.ledgerPosting.getOrCreateSystemAccount(account.companyId, OPENING_EQUITY, 'EQUITY', tx);
    const accountOnDebit = DEBIT_NORMAL.has(account.accountType) === value > 0;
    await this.ledgerPosting.postManualJournalEntryTx(tx, account.companyId, {
      debitAccountId: accountOnDebit ? account.id : equity.id,
      creditAccountId: accountOnDebit ? equity.id : account.id,
      amount: Math.abs(value),
      dateAd: nepalToday(account.createdAt).toISOString(),
      description: `Opening balance — ${account.accountName}`,
      referenceType: 'ACCOUNT_OPENING',
      referenceId: account.id,
    });
  }

  // Normal list — hidden accounts are invisible
  async findAll(companyId: string) {
    const accounts = await this.prisma.ledgerAccount.findMany({
      where: { companyId, isHidden: false },
      orderBy: { createdAt: 'desc' },
    });
    return this.withOpening(companyId, accounts);
  }

  // The opening balance shown is the one booked as an entry (plus any old one
  // still kept on the account itself). Reports read the entries, not this.
  private async withOpening<T extends { id: string; accountType: string; openingBalance: any }>(companyId: string, accounts: T[]): Promise<T[]> {
    if (!accounts.length) return accounts;
    const sums = await this.prisma.ledgerEntry.groupBy({
      by: ['accountId'],
      where: { companyId, referenceType: 'ACCOUNT_OPENING', accountId: { in: accounts.map((a) => a.id) } },
      _sum: { debit: true, credit: true },
    });
    const by = new Map(sums.map((g) => [g.accountId, Number(g._sum.debit ?? 0) - Number(g._sum.credit ?? 0)]));
    return accounts.map((a) => {
      const net = by.get(a.id) ?? 0;
      const posted = DEBIT_NORMAL.has(a.accountType) ? net : -net;
      return posted ? { ...a, openingBalance: Math.round((Number(a.openingBalance) + posted) * 100) / 100 } : a;
    });
  }

  // A hidden account opens only for an admin of the company (it is found by
  // searching with the admin's password); GeoInfosys support can't open it.
  async findOne(id: string, companyId: string, role?: string) {
    const account = await this.prisma.ledgerAccount.findFirst({ where: { id, companyId } });
    if (account?.isHidden && role !== 'ADMIN') throw new NotFoundException('Ledger account not found');
    return account ? (await this.withOpening(companyId ?? account.companyId, [account]))[0] : account;
  }

  // The opening balance is posted as an entry (see postOpeningTx); the
  // account's own openingBalance field stays 0 so it is never counted twice.
  async create(dto: CreateLedgerAccountDTO) {
    // Only expense accounts are fixed/variable; new ones get a sensible start.
    const costBehavior = dto.accountType === 'EXPENSE'
      ? (dto.costBehavior ?? defaultCostBehavior(dto.accountName))
      : null;
    const opening = Number(dto.openingBalance ?? 0);
    const created = await this.prisma.$transaction(async (tx) => {
      const account = await tx.ledgerAccount.create({ data: { ...dto, openingBalance: 0, costBehavior } as any });
      await this.postOpeningTx(tx, account, opening);
      return tx.ledgerAccount.findUnique({ where: { id: account.id } });
    });
    return (await this.withOpening(created!.companyId, [created!]))[0];
  }

  async update(id: string, companyId: string, dto: UpdateLedgerAccountDTO) {
    const account = await this.prisma.ledgerAccount.findFirst({ where: { id, companyId } });
    if (!account) throw new NotFoundException('Ledger account not found');
    const onlyCostBehavior = Object.keys(dto).every((k) => k === 'costBehavior');
    // System accounts (Salary Expense, Purchase Expenses…) stay locked, except
    // for the fixed/variable tag, which is a reporting choice, not bookkeeping.
    if (account.isSystem && !onlyCostBehavior) throw new BadRequestException('System accounts cannot be modified');
    // Changing the type would move every past entry (e.g. expenses onto the Balance Sheet).
    if (dto.accountType && dto.accountType !== account.accountType) {
      const used = await this.usedBy(id);
      if (used > 0) {
        throw new BadRequestException(`"${account.accountName}" already has ${used} entries, so its type can't change. Make a new account for the new type.`);
      }
    }
    const type = dto.accountType ?? account.accountType;
    const { openingBalance, ...rest } = dto;
    const data: any = { ...rest };
    if (type !== 'EXPENSE') data.costBehavior = null;
    else if (dto.accountType === 'EXPENSE' && !account.costBehavior && !dto.costBehavior) {
      data.costBehavior = defaultCostBehavior(dto.accountName ?? account.accountName);
    }
    const saved = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.ledgerAccount.update({ where: { id }, data });
      if (openingBalance !== undefined) {
        // An old opening balance kept on the account itself moves into the entry.
        const current = Number(account.openingBalance) + await this.openingPosted(tx, account);
        if (Math.abs(Number(openingBalance) - current) >= 0.005) {
          if (Number(account.openingBalance) !== 0) await tx.ledgerAccount.update({ where: { id }, data: { openingBalance: 0 } });
          await this.postOpeningTx(tx, updated, Number(openingBalance));
        }
      }
      return tx.ledgerAccount.findUnique({ where: { id } });
    });
    return (await this.withOpening(saved!.companyId, [saved!]))[0];
  }

  // The opening balance booked as an entry, in the account's own direction.
  private async openingPosted(tx: Prisma.TransactionClient, account: { id: string; companyId: string; accountType: string }) {
    const sum = await tx.ledgerEntry.aggregate({
      where: { companyId: account.companyId, accountId: account.id, referenceType: 'ACCOUNT_OPENING', referenceId: account.id },
      _sum: { debit: true, credit: true },
    });
    const dr = Number(sum._sum.debit ?? 0);
    const cr = Number(sum._sum.credit ?? 0);
    return DEBIT_NORMAL.has(account.accountType) ? dr - cr : cr - dr;
  }

  // An account with entries holds part of the books: it can't be deleted.
  private async assertDeletable(account: { id: string; companyId: string; accountName: string }) {
    const used = await this.usedBy(account.id);
    if (used > 0) {
      throw new BadRequestException(`"${account.accountName}" has ${used} entries, so it can't be deleted. Its history must stay in the books.`);
    }
  }

  private async deleteWithOpening(account: { id: string; companyId: string }) {
    return this.prisma.$transaction(async (tx) => {
      await this.ledgerPosting.reverseEntriesTx(tx, account.companyId, 'ACCOUNT_OPENING', account.id);
      return tx.ledgerAccount.delete({ where: { id: account.id } });
    });
  }

  async remove(id: string, companyId: string) {
    const account = await this.prisma.ledgerAccount.findFirst({ where: { id, companyId } });
    if (!account) throw new NotFoundException('Ledger account not found');
    if (account.isSystem) throw new BadRequestException('System accounts cannot be deleted');
    if (account.isHidden) throw new BadRequestException('Use the secure delete endpoint for hidden accounts');
    await this.assertDeletable(account);
    return this.deleteWithOpening(account);
  }

  // ── Hidden account operations (ADMIN only, password required) ──────────────

  private async verifyAdminPassword(userId: string, password: string) {
    if (!password || typeof password !== 'string') throw new BadRequestException('Enter your password');
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User not found');
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) throw new UnauthorizedException('Incorrect password');
  }

  async toggleHidden(id: string, companyId: string, userId: string, password: string) {
    if (!companyId) throw new BadRequestException('Company is required');
    await this.verifyAdminPassword(userId, password);
    const account = await this.prisma.ledgerAccount.findFirst({ where: { id, companyId } });
    if (!account) throw new NotFoundException('Ledger account not found');
    if (account.isSystem) throw new BadRequestException('System accounts cannot be hidden');
    return this.prisma.ledgerAccount.update({
      where: { id },
      data: { isHidden: !account.isHidden },
    });
  }

  async findHiddenByName(accountName: string, companyId: string, userId: string, password: string) {
    await this.verifyAdminPassword(userId, password);
    const account = await this.prisma.ledgerAccount.findFirst({
      where: { companyId, accountName: { contains: accountName, mode: 'insensitive' }, isHidden: true },
    });
    if (!account) throw new NotFoundException('No hidden account found with that name');
    return account;
  }

  async removeHidden(id: string, companyId: string, userId: string, password: string) {
    await this.verifyAdminPassword(userId, password);
    const account = await this.prisma.ledgerAccount.findFirst({ where: { id, companyId } });
    if (!account) throw new NotFoundException('Ledger account not found');
    if (!account.isHidden) throw new BadRequestException('Account is not hidden — use normal delete');
    await this.assertDeletable(account);
    await this.deleteWithOpening(account);
    return account;
  }
}
