import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { adToBs } from '@easy-books/shared';

// The Reports page charts, from a small set of bills worked by hand (T = today):
//   Rice (50 kg @ 100), Sugar (100 kg @ 80), Oil (10 ltr @ 300, added 120 days ago, never sold)
//   Sale A  Ram, T−45, due T−15, VAT: Rice 10 @ 150 + Sugar 40 @ 120 = 6,300 + VAT 819 = 7,119
//           paid 2,000 cash on T−5; 5 kg sugar returned (600 + VAT 78)  → owes 4,441, 15 days late
//   Sale B  Sita, T, no VAT: Rice 5 @ 200 = 1,000, paid on the spot
//   Purchase Himal, T−100, no due date, 8,000 unpaid                     → 100 days late
//   Purchase Gorkha, T−10, 2,000, paid
//   Quotations in the period: one turned into a sale, one past its date, one open
describe('Reports page analysis', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const plus = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const period = { from: plus(-60), to: today };
  let a: any;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
    const rice = await ok(admin.post('/api/v1/inventory', { itemName: 'Rice', unit: 'kg', quantity: 50, unitPurchasePrice: 100 }));
    const sugar = await ok(admin.post('/api/v1/inventory', { itemName: 'Sugar', unit: 'kg', quantity: 100, unitPurchasePrice: 80 }));
    const oil = await ok(admin.post('/api/v1/inventory', { itemName: 'Oil', unit: 'ltr', quantity: 10, unitPurchasePrice: 300 }));
    await ctx.prisma.inventoryItem.update({ where: { id: oil.id }, data: { createdAt: new Date(`${plus(-120)}T06:00:00Z`) } });

    const saleA = await ok(admin.post('/api/v1/sales', { dateAd: plus(-45), dueDate: plus(-15), isVat: true, clientName: 'Ram', items: [
      { inventoryItemId: rice.id, description: 'Rice', quantity: 10, unitPrice: 150 },
      { inventoryItemId: sugar.id, description: 'Sugar', quantity: 40, unitPrice: 120 },
    ] }));
    await ok(admin.post(`/api/v1/sales/${saleA.id}/payment`, { amount: 2000, paymentMethod: 'CASH', dateAd: plus(-5) }));
    const sugarLine = saleA.items.find((i: any) => i.description === 'Sugar');
    await ok(admin.post('/api/v1/credit-notes', { salesOrderId: saleA.id, dateAd: today, reason: 'Wet', lines: [{ orderItemId: sugarLine.id, quantity: 5 }] }));
    await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Sita', items: [{ inventoryItemId: rice.id, description: 'Rice', quantity: 5, unitPrice: 200 }], payment: { type: 'FULL', paymentMethod: 'CASH' } }));
    await ok(admin.post('/api/v1/purchases', { dateAd: plus(-100), isVat: false, vendorName: 'Himal', items: [{ description: 'Old stock', quantity: 1, unitPrice: 8000 }] }));
    await ok(admin.post('/api/v1/purchases', { dateAd: plus(-10), isVat: false, vendorName: 'Gorkha', items: [{ description: 'Bags', quantity: 1, unitPrice: 2000 }], payment: { type: 'FULL', paymentMethod: 'CASH' } }));

    const quote = (n: number) => ok(admin.post('/api/v1/quotations', { clientName: 'Hari', dateAd: plus(-20), totalAmount: n, validUntil: plus(n === 300 ? -1 : 30), items: [{ description: 'x', quantity: 1, unitPrice: n }] }));
    const won = await quote(100);
    await ctx.prisma.quotation.update({ where: { id: won.id }, data: { status: 'CONVERTED' } });
    await quote(300); // valid until yesterday → expired
    await quote(500); // still open

    a = (await admin.get('/api/v1/reports/analysis', period)).body;
  });
  afterAll(async () => { await ctx.app.close(); });

  it('who owes us: what is still unpaid, by how late', () => {
    const b = Object.fromEntries(a.receivables.buckets.map((x: any) => [x.key, x.amount]));
    expect(b).toEqual({ NOT_DUE: 0, D1_30: 4441, D31_60: 0, D61_90: 0, D90_PLUS: 0 });
    expect(a.receivables.total).toBe(4441);
    expect(a.receivables.late).toEqual([{ name: 'Ram', amount: 4441, daysLate: 15 }]);
  });

  it('whom we owe: a bill with no due date is late from its own date', () => {
    expect(a.payables.buckets.find((x: any) => x.key === 'D90_PLUS')).toEqual({ key: 'D90_PLUS', count: 1, amount: 8000 });
    expect(a.payables.total).toBe(8000);
  });

  it('top customers and suppliers: in the period, after returns, without VAT', () => {
    expect(a.topCustomers).toEqual([{ name: 'Ram', amount: 5700, bills: 1 }, { name: 'Sita', amount: 1000, bills: 1 }]);
    expect(a.topSuppliers).toEqual([{ name: 'Gorkha', amount: 2000, bills: 1 }]); // Himal's bill is before the period
  });

  it('best items: returned kilos taken off', () => {
    expect(a.bestItems).toEqual([
      { name: 'Sugar', unit: 'kg', quantity: 35, amount: 4200 },
      { name: 'Rice', unit: 'kg', quantity: 15, amount: 2500 },
    ]);
  });

  it('late payers: Ram paid 40 days after the bill; Sita paid on the spot (not listed)', () => {
    expect(a.latePayers).toEqual([{ name: 'Ram', avgDays: 40, payments: 1, amount: 2000 }]);
  });

  it('quotations: converted, expired (past its date), open', () => {
    expect(a.quotations).toEqual({
      open: { count: 1, amount: 500 }, converted: { count: 1, amount: 100 }, expired: { count: 1, amount: 300 }, cancelled: { count: 0, amount: 0 },
      total: 3, conversionRate: 50,
    });
  });

  it('slow stock: only the oil nobody bought in 90 days, at purchase price', () => {
    expect(a.slowStock).toMatchObject({ count: 1, total: 3000, days: 90 });
    expect(a.slowStock.items).toEqual([{ name: 'Oil', quantity: 10, unit: 'ltr', value: 3000, lastSold: null }]);
  });

  it('sales by BS month for this fiscal year, Shrawan first', () => {
    const [y, m] = adToBs(new Date(`${today}T00:00:00Z`)).split('-').map(Number);
    const start = m >= 4 ? y : y - 1;
    expect(a.salesByMonth.fiscalYear).toBe(`${start}-${String(start + 1).slice(-2)}`);
    expect(a.salesByMonth.months.map((x: any) => x.month)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3]);
    const thisYear = a.salesByMonth.months.reduce((s: number, x: any) => s + x.thisYear, 0);
    const lastYear = a.salesByMonth.months.reduce((s: number, x: any) => s + x.lastYear, 0);
    expect(thisYear + lastYear).toBe(6700); // both sales (Sale A may fall in last year near Shrawan)
    expect(a.salesByMonth.months.find((x: any) => x.month === m).thisYear).toBeGreaterThanOrEqual(1000);
  });

  it('a bad period is refused; staff can not see it', async () => {
    expect((await admin.get('/api/v1/reports/analysis', { from: today, to: plus(-1) })).status).toBe(400);
    const staff = (await loginAs(ctx, companyId, 'STAFF')).api;
    expect((await staff.get('/api/v1/reports/analysis', period)).status).toBe(403);
  });
});
