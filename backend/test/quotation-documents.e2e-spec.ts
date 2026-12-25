import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Quotations: the customer's copy, and a quote stays in step with its bill.
//  Q1 printable copy with the company letterhead (also for counter staff)
//  Q2 the bill is dated today's Nepal date, never a clock time
//  Q3 deleting the bill opens the quote again
//  Q4 a billed quote can't be deleted; only its notes change
//  Q5 "Billed" only by converting; a cancelled quote can't be billed and is lost in Reports
//  Q6 valid until can't be before the quote's date
//  Q7 numbered by the quote's own fiscal year; BS date saved
//  Counter staff (SALES tag) quote, but don't bill
describe('Quotation documents and rules', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const plus = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  let rice: any;
  const quote = (extra: object = {}, api = admin) => api.post('/api/v1/quotations', {
    clientName: 'Ram', clientContact: '9841234567', dateAd: today, totalAmount: 1,
    items: [{ inventoryItemId: rice.id, description: 'Rice', quantity: 2, unit: 'kg', unitPrice: 150 }], ...extra,
  });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL Retail', businessType: 'RETAIL', modules: [] })).id;
    await ctx.prisma.company.update({ where: { id: companyId }, data: { address: 'Baglung', phone: '068-520000', panVat: '600000001', abbreviation: 'JBL' } });
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    rice = await ok(admin.post('/api/v1/inventory', { itemName: 'Rice', unit: 'kg', quantity: 100, unitPurchasePrice: 100 }));
  });
  afterAll(async () => { await ctx.app.close(); });

  it('Q1: the printable copy carries the company letterhead', async () => {
    const q = await ok(quote({ isVat: true }));
    const p = await ok(admin.get(`/api/v1/quotations/${q.id}/print`));
    expect(p.company).toEqual({ name: 'JBL Retail', address: 'Baglung', phone: '068-520000', email: null, panVat: '600000001', logoUrl: null });
    expect([p.quotationNumber, Number(p.totalAmount)]).toEqual([q.quotationNumber, 339]);
  });

  it('Q2/Q3: the bill is dated today (Nepal); cancelling it opens the quote again', async () => {
    const q = await ok(quote());
    const sale = await ok(admin.post(`/api/v1/quotations/${q.id}/convert`, {}));
    expect(sale.dateAd).toBe(`${today}T00:00:00.000Z`);
    const billed = await ctx.prisma.quotation.findUnique({ where: { id: q.id } });
    expect([billed!.status, billed!.remark, billed!.salesOrderId]).toEqual(['CONVERTED', 'BILLED', sale.id]);

    await ok(admin.post(`/api/v1/sales/${sale.id}/cancel`, { reason: 'Customer changed the order' }));
    const back = await ctx.prisma.quotation.findUnique({ where: { id: q.id } });
    expect([back!.status, back!.remark, back!.salesOrderId]).toEqual(['ACTIVE', 'QUOTED', null]);
    const again = await ok(admin.post(`/api/v1/quotations/${q.id}/convert`, {}));
    expect(again.id).not.toBe(sale.id);
  });

  it('Q3: an older bill (no link yet) is found by its note', async () => {
    const q = await ok(quote());
    const sale = await ok(admin.post(`/api/v1/quotations/${q.id}/convert`, {}));
    await ctx.prisma.quotation.update({ where: { id: q.id }, data: { salesOrderId: null } });
    await ok(admin.post(`/api/v1/sales/${sale.id}/cancel`, { reason: 'Wrong items' }));
    expect((await ctx.prisma.quotation.findUnique({ where: { id: q.id } }))!.status).toBe('ACTIVE');
  });

  it('Q4: a billed quote can\'t be deleted, and only its notes can change', async () => {
    const q = await ok(quote({ validUntil: plus(10) }));
    await ok(admin.post(`/api/v1/quotations/${q.id}/convert`, {}));
    const del = await admin.del(`/api/v1/quotations/${q.id}`);
    expect(del.status).toBe(400);
    expect(del.body.message).toMatch(/delete the sales bill first/);
    for (const change of [{ clientName: 'Hari' }, { remark: 'QUOTED' }, { validUntil: plus(20) }]) {
      const r = await admin.put(`/api/v1/quotations/${q.id}`, change);
      expect([r.status, r.body.message]).toEqual([400, expect.stringMatching(/only its notes can change/)]);
    }
    await ok(admin.put(`/api/v1/quotations/${q.id}`, { description: 'Delivered on Sunday' }));
    // The same values sent back unchanged are fine.
    await ok(admin.put(`/api/v1/quotations/${q.id}`, { description: 'x', remark: 'BILLED', validUntil: plus(10) }));
  });

  it('Q5: "Billed" can\'t be picked by hand; a cancelled quote can\'t be billed and counts as lost', async () => {
    expect((await quote({ remark: 'BILLED' })).status).toBe(400);
    const q = await ok(quote({ totalAmount: 1 }));
    expect((await admin.put(`/api/v1/quotations/${q.id}`, { remark: 'BILLED' })).body.message).toMatch(/turned into a sale/);
    await ok(admin.put(`/api/v1/quotations/${q.id}`, { remark: 'CANCELLED' }));
    const r = await admin.post(`/api/v1/quotations/${q.id}/convert`, {});
    expect([r.status, r.body.message]).toEqual([400, expect.stringMatching(/marked Cancelled/)]);
    const a = await ok(admin.get('/api/v1/reports/analysis', { from: plus(-1), to: today }));
    expect(a.quotations.cancelled).toEqual({ count: 1, amount: 300 });
  });

  it('Q6: valid until can\'t be before the quote date', async () => {
    expect((await quote({ validUntil: plus(-1) })).body.message).toMatch(/can't be before the quotation date/);
    const q = await ok(quote({ validUntil: plus(5) }));
    expect((await admin.put(`/api/v1/quotations/${q.id}`, { dateAd: plus(6) })).status).toBe(400);
  });

  it('Q7: numbered by the quote\'s own fiscal year, BS date saved', async () => {
    const last = await ok(quote({ dateAd: '2025-07-01' })); // Asar 2082 → FY 2081-82
    expect(last.quotationNumber).toBe('JBL/QT/2081-82/0001');
    expect(last.dateBs).toMatch(/^2082-03-/);
    const moved = await ok(admin.put(`/api/v1/quotations/${last.id}`, { dateAd: '2025-07-02' }));
    expect(moved.dateBs).toMatch(/^2082-03-/);
  });

  it('counter staff (SALES tag) make, edit and print quotes, but don\'t bill them; plain staff only look', async () => {
    const counter = (await loginAs(ctx, companyId, 'STAFF', ['SALES'])).api;
    const q = await ok(quote({}, counter));
    await ok(counter.put(`/api/v1/quotations/${q.id}`, { description: 'Call after 5pm' }));
    expect((await counter.get(`/api/v1/quotations/${q.id}/print`)).status).toBe(200);
    expect((await counter.post(`/api/v1/quotations/${q.id}/convert`, {})).status).toBe(403);
    expect((await counter.del(`/api/v1/quotations/${q.id}`)).status).toBe(403);
    const plain = (await loginAs(ctx, companyId, 'STAFF')).api;
    expect((await quote({}, plain)).status).toBe(403);
    expect((await plain.get('/api/v1/quotations')).status).toBe(200);
  });
});
