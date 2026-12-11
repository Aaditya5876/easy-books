import { z } from 'zod';
import { withoutDefaults } from './update-schema';

export const TransactionTypeEnum = z.enum(['CASH', 'BANK', 'WALLET', 'CHEQUE', 'CREDIT']);
export const TransactionCategoryEnum = z.enum(['INCOME', 'EXPENSE', 'TRANSFER', 'INVESTMENT', 'HAND_OUTS']);
export const TransactionStatusEnum = z.enum(['PENDING', 'COMPLETED', 'CANCELLED']);

export const CreateTransactionSchema = z.object({
  companyId: z.string().uuid(),
  dateAd: z.string(),
  dateBs: z.string().optional(),
  type: TransactionTypeEnum,
  category: TransactionCategoryEnum,
  amount: z.number().positive(),
  description: z.string().optional(),
  partyName: z.string().optional(),
  reference: z.string().optional(),
  status: TransactionStatusEnum.default('COMPLETED'),
  // Every transaction is a balanced double-entry — see LedgerPostingService.postManualJournalEntryTx.
  debitAccountId: z.string().uuid().optional(),
  creditAccountId: z.string().uuid().optional(),
  // A matched/created party (vendor or customer) Ledger account — tracked as a
  // running spend/income total regardless of payment method, via a separate
  // single-sided memo entry (see LedgerPostingService.postPartyMemoEntryTx).
  // Deliberately NOT one of the two balanced legs above — it never replaces
  // the real Cash/Bank/Payable/Receivable posting.
  partyAccountId: z.string().uuid().optional(),
  // Which company bank / wallet the money went through (the only one is used when not given).
  bankAccountId: z.string().uuid().optional(),
  // Paid / received by cheque: tracked on the Cheques page until it clears.
  chequeNumber: z.string().max(40).optional(),
  chequeDate: z.string().optional(), // date written on the cheque
});

// Without defaults: editing a pending cheque's note used to mark it COMPLETED
// and post real money to the ledger.
export const UpdateTransactionSchema = z.object(withoutDefaults(CreateTransactionSchema.shape)).omit({ companyId: true }).partial().extend({
  // Pay later, now paid: the day the money actually moved (today when not given).
  paidDate: z.string().optional(),
});

export type CreateTransactionDTO = z.infer<typeof CreateTransactionSchema>;
export type UpdateTransactionDTO = z.infer<typeof UpdateTransactionSchema>;
