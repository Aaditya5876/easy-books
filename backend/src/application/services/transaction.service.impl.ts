import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { Prisma } from '@prisma/client';
import { CreateTransactionDTO, UpdateTransactionDTO, adToBs } from '@easy-books/shared';
import { LedgerPostingService } from './ledger-posting.service';
import { nepalToday } from '../../../core/utils/nepal-time';

// Where an income / expense from Transactions lands when no account is chosen.
const OTHER_INCOME = 'Other Income';
const GENERAL_EXPENSES = 'General Expenses';

// Owner money and cash<->bank transfers happen when entered: no "pay later".
// A transfer says which way by where the money goes: Cash or Bank.
function assertKindRules(category?: string, type?: string, status?: string) {
  const nowOnly = ['INVESTMENT', 'HAND_OUTS', 'TRANSFER'];
  if (category && nowOnly.includes(category) && status && status !== 'COMPLETED' && status !== 'CANCELLED') {
    throw new BadRequestException('Owner money and transfers are paid now — choose "Paid now"');
  }
  if (category === 'TRANSFER' && type !== 'CASH' && type !== 'BANK') {
    throw new BadRequestException('A transfer goes to Cash or Bank — choose which');
  }
}

@Injectable()
export class TransactionServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
  ) {}

  async findAll(companyId: string) {
    return this.prisma.transaction.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' } });
  }

  async findOne(id: string, companyId: string) {
    return this.prisma.transaction.findFirst({ where: { id, companyId } });
  }

  // Every transaction is a balanced double-entry — the transaction row and its
  // paired ledger posting are created atomically so one can never exist without the other.
  //
  // Status drives WHICH accounts get posted to, not WHETHER something posts:
  //  - COMPLETED: the real Cash/Bank/Payable/Receivable movement (resolveTransactionAccounts).
  //  - PENDING: no real money has moved yet, but the expectation should still be
  //    visible — so it posts to Accounts Receivable/Payable instead (resolvePendingAccounts),
  //    same as an accrual. See update() for how this gets reversed and re-posted
  //    once the real status is known.
  //  - CANCELLED: nothing posts — it never happened.
  async create(dto: CreateTransactionDTO) {
    assertKindRules(dto.category, dto.type, dto.status);
    const dateAd = new Date(dto.dateAd);
    return this.prisma.$transaction(async (tx) => {
      // The company bank this money went through (a transfer always involves one).
      const bankAccountId = await this.ledgerPosting.resolveBankAccountIdTx(tx, dto.companyId, dto.bankAccountId, dto.category === 'TRANSFER' ? 'BANK' : dto.type);
      const bankLedgerId = bankAccountId ? await this.ledgerPosting.ensureBankLedgerTx(tx, dto.companyId, bankAccountId) : null;
      const { debitAccountId, creditAccountId } = await this.resolveTransactionAccounts(dto, bankLedgerId);

      const transaction = await tx.transaction.create({
        data: {
          companyId: dto.companyId,
          dateAd,
          dateBs: dto.dateBs,
          type: dto.type,
          category: dto.category,
          amount: dto.amount,
          description: dto.description,
          partyName: dto.partyName,
          reference: dto.reference,
          status: dto.status,
          debitAccountId,
          creditAccountId,
          partyAccountId: dto.partyAccountId,
          bankAccountId,
        },
      });

      // By cheque: tracked on the Cheques page; clearing it there completes this transaction.
      if (dto.type === 'CHEQUE') {
        const chequeDate = dto.chequeDate ? new Date(dto.chequeDate) : dateAd;
        await tx.cheque.create({
          data: {
            companyId: dto.companyId,
            chequeNumber: (dto.chequeNumber || dto.reference || '').trim(),
            partyName: dto.partyName || dto.description || '—',
            amount: dto.amount,
            dateAd: chequeDate,
            dateBs: adToBs(chequeDate),
            issueDate: new Date(),
            isReceivable: dto.category === 'INCOME' || dto.category === 'INVESTMENT',
            bankAccountId,
            referenceType: 'TRANSACTION',
            referenceId: transaction.id,
            notes: dto.description,
            status: dto.status === 'COMPLETED' ? 'CLEARED' : dto.status === 'CANCELLED' ? 'CANCELLED' : 'ISSUED',
            ...(dto.status === 'COMPLETED' ? { clearedAt: new Date() } : {}),
          },
        });
      }

      await this.postLedgerTx(tx, transaction, null);

      // Party (vendor/customer) running ledger — a real passbook-style history,
      // not a single toggling entry. See sideForEnteringPartyLedger for the rule.
      const initialSide = sideForEnteringPartyLedger(dto.status);
      if (dto.partyAccountId && initialSide) {
        await this.ledgerPosting.postPartyLedgerLineTx(tx, dto.companyId, {
          partyAccountId: dto.partyAccountId,
          amount: dto.amount,
          dateAd: dto.dateAd,
          description: dto.description || 'Transaction entry',
          referenceId: transaction.id,
          side: initialSide,
        });
      }

      return transaction;
    });
  }

  // While a transaction is PENDING no money has moved, so the cash/bank leg is
  // replaced by Accounts Receivable/Payable. The other leg — the expense or
  // income category the user chose (e.g. "Repairs & Maintenance") — is already
  // known, so it is used from day one; only when none was chosen (or the chosen
  // account isn't an expense/income account) does it fall back to the generic
  // Purchase Expenses / Sales Revenue.
  private async resolvePendingAccounts(
    tx: Prisma.TransactionClient,
    companyId: string,
    category: string,
    chosen: { debitAccountId?: string | null; creditAccountId?: string | null },
  ) {
    const isIncome = category === 'INCOME';
    const categoryAccountId = isIncome ? chosen.creditAccountId : chosen.debitAccountId;
    const categoryAccount = categoryAccountId
      ? await tx.ledgerAccount.findFirst({ where: { id: categoryAccountId, companyId }, select: { id: true, accountType: true } })
      : null;
    const wantedType = isIncome ? 'INCOME' : 'EXPENSE';
    const categoryId = categoryAccount?.accountType === wantedType
      ? categoryAccount.id
      : (await this.ledgerPosting.getOrCreateSystemAccount(companyId, isIncome ? OTHER_INCOME : GENERAL_EXPENSES, wantedType)).id;

    if (isIncome) {
      const accountsReceivable = await this.ledgerPosting.getOrCreateSystemAccount(companyId, 'Accounts Receivable', 'ASSET');
      return { debitAccountId: accountsReceivable.id, creditAccountId: categoryId };
    }
    const accountsPayable = await this.ledgerPosting.getOrCreateSystemAccount(companyId, 'Accounts Payable', 'LIABILITY');
    return { debitAccountId: categoryId, creditAccountId: accountsPayable.id };
  }

  // dto.debitAccountId/creditAccountId are resolved independently — either side can be
  // explicitly supplied (e.g. a specific party's ledger account from the Ledger page)
  // while the other side still falls back to the default system account below.
  private async resolveTransactionAccounts(dto: CreateTransactionDTO, bankLedgerId: string | null) {
    if (dto.debitAccountId && dto.creditAccountId) {
      return { debitAccountId: dto.debitAccountId, creditAccountId: dto.creditAccountId };
    }

    const sys = (name: string, type: string) => this.ledgerPosting.getOrCreateSystemAccount(dto.companyId, name, type);
    const isCredit = dto.type === 'CREDIT';
    // WALLET (eSewa/Khalti/other) is deliberately its own pool of money, not
    // "Bank Account" — it isn't settled into a real bank until someone
    // actually withdraws it, so mixing it into the bank balance would be wrong.
    const paymentAccountName = dto.type === 'CASH'
      ? 'Cash in Hand'
      : dto.type === 'WALLET'
        ? 'Digital Wallet'
        : dto.type === 'BANK' || dto.type === 'CHEQUE'
          ? 'Bank Account'
          : 'Cash in Hand';

    // The company's own bank / wallet account when there is one.
    const usesBank = dto.type === 'BANK' || dto.type === 'CHEQUE' || dto.type === 'WALLET';
    const moneyAccount = () => (bankLedgerId && usesBank ? Promise.resolve({ id: bankLedgerId }) : sys(paymentAccountName, 'ASSET'));
    const bankAccount = () => (bankLedgerId ? Promise.resolve({ id: bankLedgerId }) : sys('Bank Account', 'ASSET'));

    // Money that isn't income or expense:
    //  INVESTMENT  owner adds money   — DR Cash/Bank, CR Owner's Capital
    //  HAND_OUTS   owner takes money  — DR Owner's Drawings, CR Cash/Bank
    //  TRANSFER    between cash/bank  — type = where it goes: BANK = cash deposited
    //              (DR Bank, CR Cash), CASH = withdrawn (DR Cash, CR Bank)
    if (dto.category === 'INVESTMENT') {
      const [money, capital] = await Promise.all([moneyAccount(), sys("Owner's Capital", 'EQUITY')]);
      return { debitAccountId: money.id, creditAccountId: capital.id };
    }
    if (dto.category === 'HAND_OUTS') {
      const [drawings, money] = await Promise.all([sys("Owner's Drawings", 'EQUITY'), moneyAccount()]);
      return { debitAccountId: drawings.id, creditAccountId: money.id };
    }
    if (dto.category === 'TRANSFER') {
      const [cash, bank] = await Promise.all([sys('Cash in Hand', 'ASSET'), bankAccount()]);
      return dto.type === 'BANK'
        ? { debitAccountId: bank.id, creditAccountId: cash.id }
        : { debitAccountId: cash.id, creditAccountId: bank.id };
    }

    // Income / expense from Transactions are never sales / purchases (those
    // come from bills, with VAT and stock): with no account chosen they land
    // in Other Income / General Expenses.
    const isIncome = dto.category === 'INCOME';
    const [cashOrBankAccount, otherIncome, generalExpenses, accountsReceivable, accountsPayable] = await Promise.all([
      moneyAccount(),
      sys(OTHER_INCOME, 'INCOME'),
      sys(GENERAL_EXPENSES, 'EXPENSE'),
      sys('Accounts Receivable', 'ASSET'),
      sys('Accounts Payable', 'LIABILITY'),
    ]);

    let defaultDebitId: string;
    let defaultCreditId: string;
    if (isIncome) {
      defaultDebitId = isCredit ? accountsReceivable.id : cashOrBankAccount.id;
      defaultCreditId = otherIncome.id;
    } else {
      defaultDebitId = generalExpenses.id;
      defaultCreditId = isCredit ? accountsPayable.id : cashOrBankAccount.id;
    }

    return {
      debitAccountId: dto.debitAccountId ?? defaultDebitId,
      creditAccountId: dto.creditAccountId ?? defaultCreditId,
    };
  }

  // The ledger for a transaction, from its current state:
  //  - Paid at once (COMPLETED, no pay date): TRANSACTION  Dr head / Cr money, on its date.
  //  - Pay later (PENDING): TRANSACTION_PENDING  Dr expense / Cr Accounts Payable
  //    (or Dr Accounts Receivable / Cr income), on its date.
  //  - Paid later (COMPLETED with a pay date): the PENDING entry stays on its own
  //    date, and TRANSACTION_PAYMENT  Dr Accounts Payable / Cr money (or Dr money /
  //    Cr Accounts Receivable) is booked on the day it was paid.
  //  - CANCELLED: nothing.
  private async postLedgerTx(
    tx: Prisma.TransactionClient,
    t: { id: string; companyId: string; category: string; status: string; amount: any; dateAd: Date; description: string | null; debitAccountId: string | null; creditAccountId: string | null },
    paidDate: Date | null,
  ) {
    if (!t.debitAccountId || !t.creditAccountId || t.status === 'CANCELLED') return;
    const description = t.description || 'Transaction entry';
    const amount = Number(t.amount);
    if (t.status === 'COMPLETED' && !paidDate) {
      await this.ledgerPosting.postManualJournalEntryTx(tx, t.companyId, {
        debitAccountId: t.debitAccountId, creditAccountId: t.creditAccountId, amount,
        dateAd: t.dateAd.toISOString(), description, referenceType: 'TRANSACTION', referenceId: t.id,
      });
      return;
    }
    const pending = await this.resolvePendingAccounts(tx, t.companyId, t.category, t);
    await this.ledgerPosting.postManualJournalEntryTx(tx, t.companyId, {
      debitAccountId: pending.debitAccountId, creditAccountId: pending.creditAccountId, amount,
      dateAd: t.dateAd.toISOString(), description: `${description} (pending)`, referenceType: 'TRANSACTION_PENDING', referenceId: t.id,
    });
    if (t.status !== 'COMPLETED' || !paidDate) return;
    const isIncome = t.category === 'INCOME';
    const owed = isIncome ? pending.debitAccountId : pending.creditAccountId;
    let money = isIncome ? t.debitAccountId : t.creditAccountId;
    // An old "on credit" entry has no cash side of its own: it was settled in cash.
    if (money === owed) money = (await this.ledgerPosting.getOrCreateSystemAccount(t.companyId, 'Cash in Hand', 'ASSET')).id;
    await this.ledgerPosting.postManualJournalEntryTx(tx, t.companyId, {
      debitAccountId: isIncome ? money : owed, creditAccountId: isIncome ? owed : money, amount,
      dateAd: paidDate.toISOString(), description: `${description} (${isIncome ? 'received' : 'paid'})`,
      referenceType: 'TRANSACTION_PAYMENT', referenceId: t.id,
    });
  }

  private async clearLedgerTx(tx: Prisma.TransactionClient, companyId: string, id: string) {
    for (const type of ['TRANSACTION', 'TRANSACTION_PENDING', 'TRANSACTION_PAYMENT']) {
      await this.ledgerPosting.reverseEntriesTx(tx, companyId, type, id);
    }
  }

  // Wrapped in one $transaction: if the ledger posting throws, the change rolls back.
  //
  // What can change after saving: date, amount, note, party name, reference,
  // status, and the expense / income account. Any change that touches the books
  // (date, amount, account, status, pay date) re-posts the ledger from the new
  // state (postLedgerTx). The kind (expense, income…), how it was paid and the
  // party account can't change: delete it and enter it again.
  //
  // `companyId` (the param) may be undefined (the frontend's generic update()
  // doesn't send it) — fine for `where`, so ledger writes use record.companyId.
  async update(id: string, companyId: string, dto: UpdateTransactionDTO) {
    return this.prisma.$transaction(async (tx) => {
      const record = await tx.transaction.findFirst({ where: { id, companyId } });
      if (!record) throw new NotFoundException('Transaction not found');
      if (dto.category && dto.category !== record.category) {
        throw new BadRequestException('What it is (expense, income, transfer…) can\'t change after saving. Delete it and enter it again.');
      }
      if (dto.type && dto.type !== record.type) {
        throw new BadRequestException('How it was paid (cash, bank, cheque…) can\'t change after saving. Delete it and enter it again.');
      }
      if (dto.partyAccountId !== undefined && dto.partyAccountId !== record.partyAccountId) {
        throw new BadRequestException('The party can\'t change after saving. Delete it and enter it again.');
      }
      // Only the expense / income account can change; the money side is fixed.
      const headSide = record.category === 'EXPENSE' ? 'debitAccountId' : record.category === 'INCOME' ? 'creditAccountId' : null;
      for (const side of ['debitAccountId', 'creditAccountId'] as const) {
        if (dto[side] === undefined || dto[side] === record[side]) continue;
        if (side !== headSide) throw new BadRequestException('Only the expense or income account can change after saving.');
        const wanted = record.category === 'INCOME' ? 'INCOME' : 'EXPENSE';
        const acct = await tx.ledgerAccount.findFirst({ where: { id: dto[side]!, companyId: record.companyId }, select: { accountType: true } });
        if (!acct || acct.accountType !== wanted) throw new BadRequestException(`Choose an ${wanted === 'INCOME' ? 'income' : 'expense'} account.`);
      }
      const effectiveStatus = dto.status ?? record.status;
      if (dto.status) assertKindRules(record.category, record.type, dto.status);

      const dateAd = dto.dateAd ? new Date(dto.dateAd) : record.dateAd;
      if (Number.isNaN(dateAd.getTime())) throw new BadRequestException('Invalid date');
      const amount = dto.amount !== undefined ? Number(dto.amount) : Number(record.amount);

      // When was it paid? Only a pay-later entry has its own pay date.
      const lastPayment = await tx.ledgerEntry.findFirst({ where: { companyId: record.companyId, referenceType: 'TRANSACTION_PAYMENT', referenceId: record.id }, select: { dateAd: true } });
      const oldPaidDate = record.status === 'COMPLETED' ? lastPayment?.dateAd ?? null : null;
      let paidDate: Date | null = null;
      if (effectiveStatus === 'COMPLETED' && (record.status === 'PENDING' || oldPaidDate)) {
        if (dto.paidDate) {
          paidDate = new Date(dto.paidDate);
          if (Number.isNaN(paidDate.getTime())) throw new BadRequestException('Invalid pay date');
          if (paidDate.getTime() > nepalToday().getTime()) throw new BadRequestException('The pay date can\'t be in the future.');
        } else {
          // Not given (e.g. its cheque cleared): the old pay date, or today.
          paidDate = oldPaidDate ?? nepalToday();
          if (paidDate.getTime() < dateAd.getTime()) paidDate = dateAd;
        }
        if (paidDate.getTime() < dateAd.getTime()) throw new BadRequestException('It can\'t be paid before its own date.');
      }

      const statusChanged = effectiveStatus !== record.status;
      const amountChanged = amount !== Number(record.amount);
      const dateChanged = dateAd.getTime() !== record.dateAd.getTime();
      const headChanged = !!headSide && dto[headSide] !== undefined && dto[headSide] !== record[headSide];
      const paidDateChanged = (paidDate?.getTime() ?? null) !== (oldPaidDate?.getTime() ?? null);

      // Bank and cheque details are fixed when the entry is made (its accounts were chosen from them).
      const { bankAccountId: _bank, chequeNumber: _no, chequeDate: _date, paidDate: _paid, ...changes } = dto;
      const updated = await tx.transaction.update({
        where: { id },
        data: { ...changes, dateAd, ...(dateChanged && !dto.dateBs ? { dateBs: adToBs(dateAd) } : {}) } as any,
      });

      if (statusChanged || amountChanged || dateChanged || headChanged || paidDateChanged) {
        await this.clearLedgerTx(tx, record.companyId, record.id);
        await this.postLedgerTx(tx, updated, paidDate);
      }

      // A cheque transaction marked done / cancelled (e.g. from the Dashboard): its cheque follows.
      if (statusChanged && record.type === 'CHEQUE' && (effectiveStatus === 'COMPLETED' || effectiveStatus === 'CANCELLED')) {
        await tx.cheque.updateMany({
          where: { companyId: record.companyId, referenceType: 'TRANSACTION', referenceId: record.id, status: { in: ['ISSUED', 'DEPOSITED'] } },
          data: effectiveStatus === 'COMPLETED' ? { status: 'CLEARED', clearedAt: new Date() } : { status: 'CANCELLED' },
        });
      }

      // Party (vendor/customer) running ledger — never deletes/replaces a prior
      // line, only ADDS a new one, so the full history stays visible (Pending's
      // Credit line stays even after a Debit line settles it, same as a real
      // passbook). On any status change, post one line whose side is whatever
      // the NEW status enters with (Credit for Pending, Debit for Completed) —
      // or, if the new status doesn't enter with a side of its own (Cancelled),
      // the side that reverses whatever the OLD status entered with. See
      // sideForPartyLedgerTransition for the full truth table.
      if (record.partyAccountId) {
        if (statusChanged) {
          const side = sideForPartyLedgerTransition(record.status, effectiveStatus);
          if (side) {
            await this.ledgerPosting.postPartyLedgerLineTx(tx, record.companyId, {
              partyAccountId: record.partyAccountId,
              amount: Number(updated.amount),
              dateAd: (side === 'DEBIT' && paidDate ? paidDate : updated.dateAd).toISOString(),
              description: updated.description || 'Transaction entry',
              referenceId: record.id,
              side,
            });
          }
        } else if (amountChanged) {
          // Status didn't change, but the amount did — post an adjusting line
          // for just the difference, same side the current status normally
          // enters with (or the opposite side if the amount went down).
          const currentSide = sideForEnteringPartyLedger(effectiveStatus);
          if (currentSide) {
            const delta = Number(updated.amount) - Number(record.amount);
            if (Math.abs(delta) > 0.005) {
              const adjustingSide = delta > 0 ? currentSide : oppositeSide(currentSide);
              await this.ledgerPosting.postPartyLedgerLineTx(tx, record.companyId, {
                partyAccountId: record.partyAccountId,
                amount: Math.abs(delta),
                dateAd: updated.dateAd.toISOString(),
                description: `${updated.description || 'Transaction entry'} (adjustment)`,
                referenceId: record.id,
                side: adjustingSide,
              });
            }
          }
        }
      }

      return updated;
    });
  }

  // Reverses everything this transaction ever posted — the real ledger entry
  // (or its PENDING accrual), and the party memo entry — before deleting the
  // row. Without this, the Transaction disappears but Cash/Bank/AP/AR (and any
  // vendor/customer tracking) stay permanently wrong with nothing left to
  // explain why.
  async remove(id: string, companyId: string) {
    return this.prisma.$transaction(async (tx) => {
      const record = await tx.transaction.findFirst({ where: { id, companyId } });
      if (!record) throw new NotFoundException('Transaction not found');

      // A cheque the bank has paid is real money: it can't just disappear.
      const cheques = await tx.cheque.findMany({ where: { companyId: record.companyId, referenceType: 'TRANSACTION', referenceId: record.id } });
      const cleared = cheques.find((c) => c.status === 'CLEARED');
      if (cleared) {
        throw new BadRequestException(`Cheque #${cleared.chequeNumber} has cleared — the bank paid it, so this can't be deleted.`);
      }
      await tx.cheque.updateMany({
        where: { companyId: record.companyId, referenceType: 'TRANSACTION', referenceId: record.id, status: { in: ['ISSUED', 'DEPOSITED'] } },
        data: { status: 'CANCELLED' },
      });

      await this.clearLedgerTx(tx, record.companyId, record.id);
      await this.ledgerPosting.reverseEntriesTx(tx, record.companyId, 'TRANSACTION_MEMO', record.id);

      return tx.transaction.delete({ where: { id } });
    });
  }
}

type PartyLedgerSide = 'CREDIT' | 'DEBIT';

function oppositeSide(side: PartyLedgerSide): PartyLedgerSide {
  return side === 'CREDIT' ? 'DEBIT' : 'CREDIT';
}

// What a status posts to the party ledger the moment a transaction enters it:
// Pending = Credit (now outstanding/owed), Completed = Debit (now settled).
// Cancelled has no line of its own — it only ever reverses whatever came before.
function sideForEnteringPartyLedger(status: string): PartyLedgerSide | null {
  if (status === 'PENDING') return 'CREDIT';
  if (status === 'COMPLETED') return 'DEBIT';
  return null;
}

// The single line to post for a status TRANSITION, covering both directions:
//  - If the new status enters with its own side, that side wins (e.g.
//    Pending→Completed posts a Debit — which also happens to be exactly the
//    reversal Pending needed, so one line does both jobs).
//  - Otherwise (moving to Cancelled, which has no side of its own), post
//    whatever reverses the OLD status's side (e.g. Completed→Cancelled posts a
//    Credit, undoing the earlier settlement Debit).
//  - No line at all if neither status ever had a side (e.g. Cancelled→Cancelled,
//    or any change that isn't actually a status change).
function sideForPartyLedgerTransition(oldStatus: string, newStatus: string): PartyLedgerSide | null {
  const entering = sideForEnteringPartyLedger(newStatus);
  if (entering) return entering;
  const oldSide = sideForEnteringPartyLedger(oldStatus);
  return oldSide ? oppositeSide(oldSide) : null;
}
