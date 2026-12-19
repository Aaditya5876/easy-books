import { describe, it, expect } from 'vitest';
import { asAttachment, attachmentUrls, fileName, EMPLOYEE_DOC_TYPES, employeeDocsPayload } from './attachments';
import { toQuotationPayload, quotationToForm } from './quotations';

describe('attachments', () => {
  it('a saved file (plain url) shows its file name', () => {
    expect(asAttachment('/uploads/c1_abc.pdf')).toEqual({ url: '/uploads/c1_abc.pdf', originalName: 'c1_abc.pdf' });
    const up = { url: '/uploads/c1_x.jpg', originalName: 'bill.jpg' };
    expect(asAttachment(up)).toBe(up);
  });

  it('keeps only the urls, for the server', () => {
    expect(attachmentUrls([{ url: '/uploads/a.jpg', originalName: 'a' }, '/uploads/b.pdf', null, {}])).toEqual(['/uploads/a.jpg', '/uploads/b.pdf']);
    expect(attachmentUrls(undefined)).toEqual([]);
  });

  it('names a file by its own name, else the end of its url', () => {
    expect(fileName({ url: '/uploads/c_1.pdf', name: 'CV.pdf' })).toBe('CV.pdf');
    expect(fileName({ url: '/uploads/c_1.pdf', originalName: 'scan.pdf' })).toBe('scan.pdf');
    expect(fileName('/uploads/c_1.pdf')).toBe('c_1.pdf');
  });

  it('lists the employee paper types the server accepts', () => {
    expect(EMPLOYEE_DOC_TYPES).toEqual(['citizenship', 'pan', 'cv', 'appointment', 'contract', 'certificate', 'other']);
  });

  it("sends an employee's papers as { url, type, name }, dropping incomplete ones", () => {
    expect(employeeDocsPayload([
      { url: '/uploads/c_1.pdf', type: 'cv', name: 'CV.pdf', extra: 1 },
      { url: '/uploads/c_2.jpg', type: 'citizenship' },
      { url: '', type: 'pan' },
      { url: '/uploads/c_3.jpg', type: 'selfie' },
    ])).toEqual([
      { url: '/uploads/c_1.pdf', type: 'cv', name: 'CV.pdf' },
      { url: '/uploads/c_2.jpg', type: 'citizenship', name: null },
    ]);
    expect(employeeDocsPayload(null)).toEqual([]);
  });
});

describe('quotation files', () => {
  it('the form starts with the saved files and sends their urls back', () => {
    const form = quotationToForm({ id: 'q1', items: [], files: ['/uploads/c_1.pdf'] });
    expect(form.attachments).toEqual(['/uploads/c_1.pdf']);
    const payload = toQuotationPayload({ ...form, client_name: 'A', attachments: [...form.attachments, { url: '/uploads/c_2.jpg', originalName: 'x.jpg' }] }, { isEdit: true });
    expect(payload.attachments).toEqual(['/uploads/c_1.pdf', '/uploads/c_2.jpg']);
  });

  it('a billed quotation can still change its files', () => {
    expect(toQuotationPayload({ notes: 'n', attachments: ['/uploads/c_1.pdf'] }, { isEdit: true, converted: true }).attachments).toEqual(['/uploads/c_1.pdf']);
  });

  it('a new quotation with no files sends an empty list', () => {
    expect(toQuotationPayload({ client_name: 'A', items: [] }).attachments).toEqual([]);
  });
});
