import { BadRequestException } from '@nestjs/common';

// The PDF of a bill or quotation, made in the browser from the printed copy
// (so Nepali names and the letterhead come out as printed) and sent as base64.
// Checked here before it goes out with an email: a real PDF, not too large.
// 3 MB keeps the request (base64 is ~4/3 bigger) under Vercel's 4.5 MB limit.
export const MAX_EMAIL_PDF_BYTES = 3 * 1024 * 1024;
// JSON body limit for the app: room for one emailed PDF.
export const JSON_BODY_LIMIT = '5mb';

export type MailAttachment = { filename: string; content: Buffer; contentType: string };

export function pdfAttachment(raw: unknown, number: string): MailAttachment[] {
  if (raw === undefined || raw === null || raw === '') return [];
  if (typeof raw !== 'string') throw new BadRequestException('The PDF could not be read');
  const b64 = raw.replace(/^data:application\/pdf;base64,/, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new BadRequestException('The PDF could not be read');
  const content = Buffer.from(b64, 'base64');
  if (content.length > MAX_EMAIL_PDF_BYTES) throw new BadRequestException('The PDF is too large to email (over 3 MB)');
  if (content.subarray(0, 5).toString('latin1') !== '%PDF-') throw new BadRequestException('The attached file is not a PDF');
  const filename = `${String(number || 'document').replace(/[^\w.-]+/g, '_')}.pdf`;
  return [{ filename, content, contentType: 'application/pdf' }];
}
