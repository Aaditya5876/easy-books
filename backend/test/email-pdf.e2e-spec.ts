import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday, sent } from './helpers/app';

// Email with the PDF: the bill or quotation the customer gets is the same
// printed copy (letterhead, Nepali names), attached as <number>.pdf.
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const pdf64 = PDF.toString('base64');
type Att = { filename: string; content: Buffer; contentType: string };

describe('Emailing bills and quotations with the PDF attached', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Pdf Co', businessType: 'RETAIL', modules: [] })).id;
    await ctx.prisma.company.update({ where: { id: companyId }, data: { email: 'shop@pdfco.np' } });
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  const items = [{ description: 'Cement', quantity: 2, unit: 'Bag', unitPrice: 800 }];
  const sale = async () => (await admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Hari', items })).body;
  const quote = async (extra = {}) => {
    const res = await admin.post('/api/v1/quotations', { dateAd: today, totalAmount: 0, clientName: 'Sita <i>Traders</i>', items, ...extra });
    expect(res.status).toBe(201);
    return res.body;
  };

  describe('sales bill', () => {
    it('attaches the PDF as <bill number>.pdf (a data: URL works too)', async () => {
      const bill = await sale();
      sent.mail.length = 0;
      const res = await admin.post(`/api/v1/sales/${bill.id}/email`, { to: 'hari@example.com', pdf: `data:application/pdf;base64,${pdf64}` });
      expect(res.status).toBe(201);
      const att = (sent.mail[0] as unknown[])[4] as Att[];
      expect(att).toHaveLength(1);
      expect(att[0].filename).toBe(`${bill.invoiceNumber.replace(/[^\w.-]+/g, '_')}.pdf`);
      expect(att[0].contentType).toBe('application/pdf');
      expect(Buffer.compare(att[0].content, PDF)).toBe(0);
    });

    it('still sends without a PDF (older app), with no attachment', async () => {
      const bill = await sale();
      sent.mail.length = 0;
      expect((await admin.post(`/api/v1/sales/${bill.id}/email`, { to: 'hari@example.com' })).status).toBe(201);
      expect((sent.mail[0] as unknown[])[4] ?? []).toEqual([]);
    });

    it('refuses something that is not a PDF, or one too big; nothing is sent', async () => {
      const bill = await sale();
      sent.mail.length = 0;
      const notPdf = await admin.post(`/api/v1/sales/${bill.id}/email`, { to: 'hari@example.com', pdf: Buffer.from('<html>hi</html>').toString('base64') });
      expect(notPdf.status).toBe(400);
      expect(notPdf.body.message).toMatch(/PDF/);
      expect((await admin.post(`/api/v1/sales/${bill.id}/email`, { to: 'hari@example.com', pdf: 12345 })).status).toBe(400);
      const big = Buffer.concat([PDF, Buffer.alloc(3 * 1024 * 1024)]).toString('base64');
      const tooBig = await admin.post(`/api/v1/sales/${bill.id}/email`, { to: 'hari@example.com', pdf: big });
      expect(tooBig.status).toBe(400);
      expect(tooBig.body.message).toMatch(/too large/);
      expect(sent.mail).toHaveLength(0);
    });
  });

  describe('quotation', () => {
    it('emails the quotation with lines, total, validity and the PDF; replies go to the company', async () => {
      const q = await quote({ validUntil: today, isVat: true });
      sent.mail.length = 0;
      const res = await admin.post(`/api/v1/quotations/${q.id}/email`, { to: ' sita@example.com ', note: 'As discussed', pdf: pdf64 });
      expect(res.status).toBe(201);
      expect(res.body).toEqual({ sent: true, to: 'sita@example.com' });
      const [to, subject, html, replyTo, att] = sent.mail[0] as [string, string, string, string, Att[]];
      expect([to, replyTo]).toEqual(['sita@example.com', 'shop@pdfco.np']);
      expect(subject).toBe(`Quotation ${q.quotationNumber} from Pdf Co`);
      expect(html).toContain('Cement');
      expect(html).toContain('NPR 1,808.00'); // 1600 + 13% VAT
      expect(html).toContain('Valid until');
      expect(html).toContain('As discussed');
      expect(html).toContain('Sita &lt;i&gt;Traders&lt;/i&gt;');
      expect(html).not.toContain('<i>Traders</i>');
      expect(att[0].filename).toBe(`${q.quotationNumber.replace(/[^\w.-]+/g, '_')}.pdf`);
    });

    it('refuses a bad address, a bad PDF, another company\'s quotation; reports a failed send', async () => {
      const q = await quote();
      const url = `/api/v1/quotations/${q.id}/email`;
      expect((await admin.post(url, { to: 'nope' })).status).toBe(400);
      expect((await admin.post(url, { to: 'a@example.com', pdf: 'bm90IGEgcGRm' })).status).toBe(400);
      const other = (await createCompany(ctx.prisma, { name: 'Other', businessType: 'RETAIL', modules: [] })).id;
      const otherAdmin = (await loginAs(ctx, other, 'ADMIN')).api;
      expect((await otherAdmin.post(`/api/v1/quotations/${q.id}/email`, { to: 'a@example.com' })).status).toBe(404);
      const fail = await admin.post(url, { to: 'fail@example.com' });
      expect(fail.status).toBe(503);
      expect(fail.body.message).toMatch(/could not be sent/);
    });

    it('any staff can send a quotation (like WhatsApp); a teacher cannot', async () => {
      const q = await quote();
      const staff = (await loginAs(ctx, companyId, 'STAFF')).api;
      expect((await staff.post(`/api/v1/quotations/${q.id}/email`, { to: 'a@example.com' })).status).toBe(201);
      const teacher = (await loginAs(ctx, companyId, 'TEACHER')).api;
      expect((await teacher.post(`/api/v1/quotations/${q.id}/email`, { to: 'a@example.com' })).status).toBe(403);
    });
  });
});
