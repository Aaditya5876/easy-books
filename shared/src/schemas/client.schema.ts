import { z } from 'zod';
import { AttachmentsField } from './attachments.schema';
import { PAYMENT_TERMS } from '../payment-terms';
import { withoutDefaults, optionalEmail } from './update-schema';

export const ClientStatusEnum = z.enum(['ACTIVE', 'INACTIVE', 'PROSPECT']);

export const CreateClientSchema = z.object({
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
  crmStatus: ClientStatusEnum.default('ACTIVE'),
  // Already owed before this party was added (we owe a vendor / a client owes us).
  openingBalance: z.coerce.number().finite().min(0).optional(),
  // Days given to pay a bill; an udharo bill with no due date gets one from it.
  paymentTerms: z.enum(PAYMENT_TERMS).nullable().optional(),
  // Most that may be owed at once (warning on udharo sales; credit left with a vendor).
  creditLimit: z.coerce.number().finite().min(0).nullable().optional(),
  notes: z.string().optional(),
  // PAN/VAT certificate, agreement…: filed in Memo → Supporting Documents.
  // On edit: missing = unchanged, [] = remove all.
  attachments: AttachmentsField.optional(),
});

export const UpdateClientSchema = z.object(withoutDefaults(CreateClientSchema.shape)).omit({ companyId: true }).partial();

export type CreateClientDTO = z.infer<typeof CreateClientSchema>;
export type UpdateClientDTO = z.infer<typeof UpdateClientSchema>;
