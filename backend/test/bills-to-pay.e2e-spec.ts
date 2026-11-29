import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Dashboard reminder: purchase bills still to pay — overdue first, then due
// in the next 7 days — with the vendor and what is still due (after TDS).
describe('Bills to pay (Dashboard)', () => {
  let ctx: TestContext;
  let admin: Api;
  const today = nepalToday();
  const day = (n: number) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const OLD = '2026-10-01';
  const bill = (vendorName: string, price: number, extra: object = {}) =>
    admin.post('/api/v1/purchases', { dateAd: OLD, isVat: false, vendorName, items: [{ description: 'Goods', quantity: 1, unitPrice: price }], ...extra });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;

    await bill('Himal Traders', 50000, { dueDate: day(-10) }); // overdue 10 days
    const part = (await bill('Sagar Dairy', 20000, { dueDate: day(-2) })).body.id; // overdue, part paid
    expect((await admin.post(`/api/v1/purchases/${part}/payment`, { amount: 5000, paymentMethod: 'CASH', dateAd: today })).status).toBe(201);
    await bill('Nepal Audit', 10000, { dueDate: day(3), tdsRate: 1.5 }); // due in 3 days, TDS kept back when paid
    await bill('Gas Suppliers', 4000, { dueDate: today }); // due today
    await bill('Later Ltd', 9000, { dueDate: day(20) }); // due later
    await bill('No Date Co', 7000); // no due date
    await bill('Paid Co', 3000, { dueDate: day(-5), payment: { type: 'FULL', paymentMethod: 'CASH' } }); // paid: never listed
  });
  afterAll(async () => { await ctx.app.close(); });

  it('overdue bills, most overdue first, with what is still due', async () => {
    const res = await admin.get('/api/v1/purchases/to-pay');
    expect(res.status).toBe(200);
    expect(res.body.overdue.map((b: any) => [b.vendorName, b.due, b.daysOverdue])).toEqual([
      ['Himal Traders', 50000, 10],
      ['Sagar Dairy', 15000, 2],
    ]);
    expect(res.body.overdue[0]).toMatchObject({ id: expect.any(String), orderNumber: expect.any(String), dueDate: expect.stringContaining(day(-10)) });
  });

  it('due in the next 7 days (today included), soonest first; the cash due is after TDS', async () => {
    const res = await admin.get('/api/v1/purchases/to-pay');
    expect(res.body.dueThisWeek.map((b: any) => [b.vendorName, b.due, b.daysLeft])).toEqual([
      ['Gas Suppliers', 4000, 0],
      ['Nepal Audit', 9850, 3],
    ]);
  });

  it('totals, including bills due later and bills with no due date', async () => {
    const res = await admin.get('/api/v1/purchases/to-pay');
    expect(res.body.totals).toEqual({
      overdue: { count: 2, amount: 65000 },
      dueThisWeek: { count: 2, amount: 13850 },
      later: { count: 1, amount: 9000 },
      noDueDate: { count: 1, amount: 7000 },
      all: { count: 6, amount: 94850 },
    });
  });

  it('staff cannot see it', async () => {
    const companyId = (await ctx.prisma.company.findFirst({ where: { name: 'JBL' } }))!.id;
    const staff = (await loginAs(ctx, companyId, 'STAFF')).api;
    expect((await staff.get('/api/v1/purchases/to-pay')).status).toBe(403);
  });
});
