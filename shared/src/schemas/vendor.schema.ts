import { z } from 'zod';
import { AttachmentsField } from './attachments.schema';
import { optionalEmail } from './update-schema';
import { PAYMENT_TERMS, CREDIT_DAYS_MIN, CREDIT_DAYS_MAX } from '../payment-terms';

export const CreateVendorSchema = z.object({
  companyId: z.string().uuid(),
  // Workflow job this record belongs to (must be the same company's task).
  taskId: z.string().uuid().optional().nullable(),
  name: z.string().min(1),
  abbreviation: z.string().optional(),
  contactPerson: z.string().optional(),
  email: optionalEmail(), // blank = no email
  phone: z.string().optional(),
  address: z.string().optional(),
  panVat: z.string().optional(),
  bankDetails: z.string().optional(),
  // Already owed before this party was added (we owe a vendor / a client owes us).
  openingBalance: z.coerce.number().finite().min(0).optional(),
  // Days given to pay a bill; an udharo bill with no due date gets one from it.
  paymentTerms: z.enum(PAYMENT_TERMS).nullable().optional(),
  // CUSTOM terms: the agreed days (required then; dropped for other terms).
  creditDays: z.coerce.number().int().min(CREDIT_DAYS_MIN).max(CREDIT_DAYS_MAX).nullable().optional(),
  // Date of the written credit agreement (VAT Act s.17(9): signed before a
  // bill, it lets that bill's VAT credit wait for the agreed period).
  creditAgreementDate: z.coerce.date().nullable().optional(),
  // Most that may be owed at once (warning on udharo sales; credit left with a vendor).
  creditLimit: z.coerce.number().finite().min(0).nullable().optional(),
  notes: z.string().optional(),
  // PAN/VAT certificate, agreement…: filed in Memo → Supporting Documents.
  // On edit: missing = unchanged, [] = remove all.
  attachments: AttachmentsField.optional(),
});

export const UpdateVendorSchema = CreateVendorSchema.omit({ companyId: true }).partial();

export type CreateVendorDTO = z.infer<typeof CreateVendorSchema>;
export type UpdateVendorDTO = z.infer<typeof UpdateVendorSchema>;
