import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { Prisma } from '@prisma/client';
import { CreateTransactionDTO, UpdateTransactionDTO, adToBs } from '@easy-books/shared';
import { LedgerPostingService } from './ledger-posting.service';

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

      if (dto.status === 'COMPLETED') {
        await this.ledgerPosting.postManualJournalEntryTx(tx, dto.companyId, {
          debitAccountId,
          creditAccountId,
          amount: dto.amount,
          dateAd: dto.dateAd,
          description: dto.description || 'Transaction entry',
          referenceType: 'TRANSACTION',
          referenceId: transaction.id,
        });
      } else if (dto.status === 'PENDING') {
        const pending = await this.resolvePendingAccounts(tx, dto.companyId, dto.category, { debitAccountId, creditAccountId });
        await this.ledgerPosting.postManualJournalEntryTx(tx, dto.companyId, {
          debitAccountId: pending.debitAccountId,
          creditAccountId: pending.creditAccountId,
          amount: dto.amount,
          dateAd: dto.dateAd,
          description: `${dto.description || 'Transaction entry'} (pending)`,
          referenceType: 'TRANSACTION_PENDING',
          referenceId: transaction.id,
        });
      }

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

  // Wrapped in one $transaction — same reasoning as create(): if the ledger
  // posting below throws, the change must roll back with it.
  //
  // Whatever was previously posted for this transaction (a PENDING accrual
  // entry, a COMPLETED real entry, or nothing if it was CANCELLED) is reversed
  // first, then re-posted correctly for the new status AND/OR new amount. This
  // keeps every transition — PENDING→COMPLETED, PENDING→CANCELLED,
  // COMPLETED→CANCELLED, COMPLETED→PENDING, or just "the amount was wrong" —
  // consistent with a single rule instead of only handling the status change.
  //
  // Note: changing category/type post-creation is NOT handled here — that would
  // need the debit/credit *accounts* re-resolved, not just the amount reposted,
  // and there's no UI path that edits those fields today.
  // `companyId` (the param) comes from the controller's `@Query('companyId')`,
  // which the frontend's generic update() call never actually sends — it's
  // undefined in practice. That's harmless for `where` filters (Prisma omits
  // undefined there), which is why the record lookup below still works, but it
  // is NOT harmless for ledger *writes*: postManualJournalEntryTx/
  // postPartyLedgerLineTx put companyId into a `create()` payload, where Prisma
  // requires a real value. So everything below uses `record.companyId` (read
  // straight from the found row) instead of the param, once the record is found.
  async update(id: string, companyId: string, dto: UpdateTransactionDTO) {
    return this.prisma.$transaction(async (tx) => {
      const record = await tx.transaction.findFirst({ where: { id, companyId } });
      if (!record) throw new NotFoundException('Transaction not found');
      if (dto.status) assertKindRules(dto.category ?? record.category, dto.type ?? record.type, dto.status);

      // Bank and cheque details are fixed when the entry is made (its accounts were chosen from them).
      const { bankAccountId: _bank, chequeNumber: _no, chequeDate: _date, ...changes } = dto;
      const updated = await tx.transaction.update({ where: { id }, data: changes as any });

      const statusChanged = !!dto.status && dto.status !== record.status;
      const amountChanged = dto.amount !== undefined && Number(dto.amount) !== Number(record.amount);
      const effectiveStatus = dto.status ?? record.status;

      // A cheque transaction marked done / cancelled (e.g. from the Dashboard): its cheque follows.
      if (statusChanged && record.type === 'CHEQUE' && (effectiveStatus === 'COMPLETED' || effectiveStatus === 'CANCELLED')) {
        await tx.cheque.updateMany({
          where: { companyId: record.companyId, referenceType: 'TRANSACTION', referenceId: record.id, status: { in: ['ISSUED', 'DEPOSITED'] } },
          data: effectiveStatus === 'COMPLETED' ? { status: 'CLEARED', clearedAt: new Date() } : { status: 'CANCELLED' },
        });
      }

      if ((statusChanged || amountChanged) && record.debitAccountId && record.creditAccountId) {
        await this.ledgerPosting.reverseEntriesTx(tx, record.companyId, 'TRANSACTION', record.id);
        await this.ledgerPosting.reverseEntriesTx(tx, record.companyId, 'TRANSACTION_PENDING', record.id);

        if (effectiveStatus === 'COMPLETED') {
          await this.ledgerPosting.postManualJournalEntryTx(tx, record.companyId, {
            debitAccountId: record.debitAccountId,
            creditAccountId: record.creditAccountId,
            amount: Number(updated.amount),
            dateAd: updated.dateAd.toISOString(),
            description: updated.description || 'Transaction entry',
            referenceType: 'TRANSACTION',
            referenceId: record.id,
          });
        } else if (effectiveStatus === 'PENDING') {
          const pending = await this.resolvePendingAccounts(tx, record.companyId, updated.category, {
            debitAccountId: record.debitAccountId,
            creditAccountId: record.creditAccountId,
          });
          await this.ledgerPosting.postManualJournalEntryTx(tx, record.companyId, {
            debitAccountId: pending.debitAccountId,
            creditAccountId: pending.creditAccountId,
            amount: Number(updated.amount),
            dateAd: updated.dateAd.toISOString(),
            description: `${updated.description || 'Transaction entry'} (pending)`,
            referenceType: 'TRANSACTION_PENDING',
            referenceId: record.id,
          });
        }
        // CANCELLED: nothing to re-post — already reversed above.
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
              dateAd: updated.dateAd.toISOString(),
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

      await this.ledgerPosting.reverseEntriesTx(tx, companyId, 'TRANSACTION', record.id);
      await this.ledgerPosting.reverseEntriesTx(tx, companyId, 'TRANSACTION_PENDING', record.id);
      await this.ledgerPosting.reverseEntriesTx(tx, companyId, 'TRANSACTION_MEMO', record.id);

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
