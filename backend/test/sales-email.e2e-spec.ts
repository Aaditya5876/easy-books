import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday, sent } from './helpers/app';

// Sales → Email: a saved bill goes to the customer, from the company.
describe('Emailing a sales bill', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Mail Co', businessType: 'RETAIL', modules: [] })).id;
    await ctx.prisma.company.update({ where: { id: companyId }, data: { email: 'shop@mailco.np', address: 'Baglung' } });
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  const sale = async () => (await admin.post('/api/v1/sales', {
    dateAd: today, isVat: true, clientName: 'Ram <b>Kirana</b>',
    items: [{ description: 'Rice 25kg', quantity: 2, unit: 'Bag', unitPrice: 1000 }],
  })).body;

  it('sends the bill with lines, VAT, total and amount due; replies go to the company', async () => {
    const bill = await sale();
    sent.mail.length = 0;
    const res = await admin.post(`/api/v1/sales/${bill.id}/email`, { to: ' ram@example.com ', note: 'Thank you!' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ sent: true, to: 'ram@example.com' });
    const [to, subject, html, replyTo] = sent.mail[0] as string[];
    expect([to, replyTo]).toEqual(['ram@example.com', 'shop@mailco.np']);
    expect(subject).toBe(`Tax Invoice ${bill.invoiceNumber} from Mail Co`);
    expect(html).toContain('Rice 25kg');
    expect(html).toContain('NPR 2,260.00'); // 2 × 1000 + 13% VAT
    expect(html).toContain('Amount due');
    expect(html).toContain('Thank you!');
    // Typed text is escaped, never HTML.
    expect(html).toContain('Ram &lt;b&gt;Kirana&lt;/b&gt;');
    expect(html).not.toContain('<b>Kirana</b>');
  });

  it('refuses a bad address, another company\'s bill, and reports a failed send', async () => {
    const bill = await sale();
    expect((await admin.post(`/api/v1/sales/${bill.id}/email`, { to: 'not-an-email' })).status).toBe(400);
    expect((await admin.post(`/api/v1/sales/${bill.id}/email`, {})).status).toBe(400);
    const other = (await createCompany(ctx.prisma, { name: 'Other Co', businessType: 'RETAIL', modules: [] })).id;
    const otherAdmin = (await loginAs(ctx, other, 'ADMIN')).api;
    expect((await otherAdmin.post(`/api/v1/sales/${bill.id}/email`, { to: 'x@example.com' })).status).toBe(404);
    const fail = await admin.post(`/api/v1/sales/${bill.id}/email`, { to: 'fail@example.com' });
    expect(fail.status).toBe(503);
    expect(fail.body.message).toMatch(/could not be sent/);
  });

  it('staff can send; a cancelled bill cannot be sent', async () => {
    const bill = await sale();
    const staff = (await loginAs(ctx, companyId, 'STAFF')).api;
    expect((await staff.post(`/api/v1/sales/${bill.id}/email`, { to: 'ram@example.com' })).status).toBe(201);
    await ctx.prisma.salesOrder.update({ where: { id: bill.id }, data: { status: 'CANCELLED' } });
    expect((await admin.post(`/api/v1/sales/${bill.id}/email`, { to: 'ram@example.com' })).status).toBe(400);
  });
});
