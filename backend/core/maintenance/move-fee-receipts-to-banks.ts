import { PrismaClient } from '@prisma/client';
import { LedgerPostingService } from '../../src/application/services/ledger-posting.service';

// Fee receipts paid into a school's bank / eSewa / Khalti account used to be
// posted to a shared "Bank Account" (or "eSewa Wallet" / "Khalti Wallet")
// instead of that account's own ledger, so each bank's balance was off from
// its statement and wallets were missing from Cash Flow. This moves each such
// entry to the bank the receipt names, and moves the balance with it.
// Safe to run again: an entry already on its bank is left alone. Entries in a
// closed fiscal year are left too (reported), since that year is locked.
const SHARED = ['Bank Account', 'eSewa Wallet', 'Khalti Wallet'];

export async function moveFeeReceiptsToBanks(prisma: PrismaClient) {
  const posting = new LedgerPostingService(prisma as any);
  const entries = await prisma.ledgerEntry.findMany({
    where: { referenceType: 'FEE_PAYMENT', account: { accountName: { in: SHARED }, isSystem: true } },
    include: { account: { select: { id: true, accountType: true } } },
  });
  let moved = 0;
  let lockedYear = 0;
  for (const e of entries) {
    const payment = await prisma.feePayment.findUnique({ where: { id: e.referenceId! }, select: { bankAccountId: true, method: true } });
    if (!payment?.bankAccountId || payment.method === 'CASH') continue;
    try {
      await prisma.$transaction(async (tx) => {
        await posting.assertOpenTx(tx as any, e.companyId, [e.dateAd]);
        const bankLedgerId = await posting.ensureBankLedgerTx(tx as any, e.companyId, payment.bankAccountId!);
        if (bankLedgerId === e.accountId) return;
        // Both are asset accounts: a debit adds to the balance, a credit takes away.
        const delta = Number(e.debit) - Number(e.credit);
        await tx.ledgerEntry.update({ where: { id: e.id }, data: { accountId: bankLedgerId } });
        await tx.ledgerAccount.update({ where: { id: e.accountId }, data: { currentBalance: { decrement: delta } } });
        await tx.ledgerAccount.update({ where: { id: bankLedgerId }, data: { currentBalance: { increment: delta } } });
        moved++;
      });
    } catch (err) {
      if (/closed|locked/i.test((err as Error).message)) lockedYear++;
      else throw err;
    }
  }
  return { moved, lockedYear };
}
