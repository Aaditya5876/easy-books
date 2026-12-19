import { z } from 'zod';

// Files attached in a form: the upload results ({ url, originalName, … }) or
// plain urls. The server keeps only the urls and checks each is one of this
// company's own uploads (/uploads/<companyId>_…). Up to 10 per record.
export const MAX_ATTACHMENTS = 10;

export const AttachmentsField = z
  .array(z.union([z.string(), z.object({ url: z.string() }).passthrough()]))
  .max(MAX_ATTACHMENTS, `Attach at most ${MAX_ATTACHMENTS} files`);

// An employee's private papers: kept on the employee record only (never in
// Memo, which every staff member can open).
export const EMPLOYEE_DOCUMENT_TYPES = ['citizenship', 'pan', 'cv', 'appointment', 'contract', 'certificate', 'other'] as const;
export const EmployeeDocumentTypeEnum = z.enum(EMPLOYEE_DOCUMENT_TYPES);

export const EmployeeDocumentsField = z
  .array(z.object({
    url: z.string(),
    type: EmployeeDocumentTypeEnum,
    // The file's own name, shown in the list.
    name: z.string().max(200).optional().nullable(),
  }))
  .max(MAX_ATTACHMENTS, `Attach at most ${MAX_ATTACHMENTS} papers`);

export type EmployeeDocument = { url: string; type: (typeof EMPLOYEE_DOCUMENT_TYPES)[number]; name: string | null };
