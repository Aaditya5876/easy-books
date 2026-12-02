import { z } from 'zod';
import { withoutDefaults } from './update-schema';

export const CreateBankAccountSchema = z.object({
  companyId: z.string().uuid(),
  bankName: z.string().min(1),
  accountNumber: z.string().min(1),
  accountType: z.string().optional(),
  branch: z.string().optional(),
  // Money already in the account when it is added (posted to the ledger as its opening balance).
  // currentBalance is the older name for the same field.
  openingBalance: z.number().finite().optional(),
  currentBalance: z.number().finite().optional(),
  portalUrl: z.string().url().optional(),
  qrCodeUrl: z.string().optional(), // relative /uploads/... path from the upload endpoint, not a full URL
  paymentType: z.enum(['BANK', 'ESEWA', 'KHALTI']).default('BANK'),
});

// Without defaults: renaming an account used to reset its balance to 0.
export const UpdateBankAccountSchema = z.object(withoutDefaults(CreateBankAccountSchema.shape)).omit({ companyId: true }).partial();

export type CreateBankAccountDTO = z.infer<typeof CreateBankAccountSchema>;
export type UpdateBankAccountDTO = z.infer<typeof UpdateBankAccountSchema>;
