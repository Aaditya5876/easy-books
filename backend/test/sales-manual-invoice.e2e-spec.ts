import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// A sales bill can take a hand-typed invoice number (e.g. from a printed bill
// book) instead of the next one in the series; numbers never repeat.
describe('Sales — invoice number typed by hand', () => {
  let ctx: TestContext;
  let admin: Api;
  const today = nepalToday();
  const sale = (body: object = {}) => admin.post('/api/v1/sales', {
    dateAd: today, isVat: false, clientName: 'Rabin KC', items: [{ description: 'Pen', quantity: 1, unitPrice: 100 }],
    payment: { type: 'FULL', paymentMethod: 'CASH' }, ...body,
  });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const companyId = (await createCompany(ctx.prisma, { name: 'ABC Stationery', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  it('uses the typed number, and the series carries on without it', async () => {
    const first = (await sale()).body.invoiceNumber;
    const manual = await sale({ manualInvoiceNumber: '  BB-0457 ' });
    expect([manual.status, manual.body.invoiceNumber]).toEqual([201, 'BB-0457']);
    const next = (await sale()).body.invoiceNumber;
    expect(Number(next.split('/').pop())).toBe(Number(first.split('/').pop()) + 1);
  });

  it('a number already used is refused', async () => {
    const r = await sale({ manualInvoiceNumber: 'BB-0457' });
    expect([r.status, r.body.message]).toEqual([400, 'Invoice number BB-0457 is already used']);
  });

  it('the series skips a number someone typed by hand', async () => {
    const last = (await sale()).body.invoiceNumber as string;
    const parts = last.split('/');
    const seq = parts.pop()!;
    const taken = [...parts, String(Number(seq) + 1).padStart(seq.length, '0')].join('/');
    expect((await sale({ manualInvoiceNumber: taken })).status).toBe(201);
    const after = (await sale()).body.invoiceNumber as string;
    expect(after).not.toBe(taken);
    expect(Number(after.split('/').pop())).toBe(Number(taken.split('/').pop()) + 1);
  });

  it('odd characters are refused; blank uses the series', async () => {
    expect((await sale({ manualInvoiceNumber: '<b>1</b>' })).body.message).toBe('Invoice number can have letters, numbers and / - . # only');
    expect((await sale({ manualInvoiceNumber: '   ' })).body.invoiceNumber).toMatch(/\/\d+$/);
  });
});
