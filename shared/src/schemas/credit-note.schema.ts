import { z } from 'zod';

export const CreditNoteStatusEnum = z.enum(['OPEN', 'APPLIED', 'CLOSED', 'CANCELLED']);

// A return against one bill (credit note on a sale, debit note on a purchase).
// Either `lines` (qty returned per bill line; stock items go back to / out of
// stock) or `amount` (before VAT — an overcharge or a later discount). VAT is
// worked out from the bill. `refund`: money given back on the spot when the
// bill was already paid.
const ReturnLine = z.object({
  orderItemId: z.string().uuid(),
  quantity: z.coerce.number().positive().finite(),
});
const Refund = z.object({
  amount: z.coerce.number().positive().finite(),
  paymentMethod: z.enum(['CASH', 'BANK_TRANSFER', 'CHEQUE', 'QR']),
  bankAccountId: z.string().uuid().optional(), // which company bank, when not cash
});
const returnNote = {
  dateAd: z.string().min(1),
  reason: z.string().trim().min(1).max(200),
  lines: z.array(ReturnLine).max(200).optional(),
  amount: z.coerce.number().positive().finite().optional(),
  refund: Refund.nullable().optional(),
  notes: z.string().max(500).optional(),
  // Returned after the bill's credit term with the VAT kept on the bill: only
  // the amount before VAT comes off (allowed once the term is over).
  vatRetained: z.boolean().optional(),
};
const oneWay = (d: { lines?: unknown[]; amount?: number }) => (d.lines?.length ? 1 : 0) + (d.amount ? 1 : 0) === 1;
const oneWayMsg = { message: 'Give the returned lines or an amount (one of them)' };

export const CreateCreditNoteSchema = z.object({ salesOrderId: z.string().uuid(), ...returnNote }).refine(oneWay, oneWayMsg);
export const CreateDebitNoteSchema = z.object({ purchaseOrderId: z.string().uuid(), ...returnNote }).refine(oneWay, oneWayMsg);

export type CreateCreditNoteDTO = z.infer<typeof CreateCreditNoteSchema>;
export type CreateDebitNoteDTO = z.infer<typeof CreateDebitNoteSchema>;
