import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Stock valuation: goods still on the shelf are not a cost yet.
//   Rice: bought 100 kg @ 80 (8,000), sold 50 kg @ 100 (5,000) → 50 kg left = 4,000
//   Sugar: added with 10 kg already on the shelf @ 100 (1,000), sold 4 kg @ 150 (600)
// Cost of goods sold = opening 0 + purchases 8,000 + stock added 1,000 − closing (4,000 + 600) = 4,400
// Gross profit = sales 5,600 − 4,400 = 1,200.
describe('Stock valuation in the statements', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const period = { from: today, to: today };

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
    const rice = await ok(admin.post('/api/v1/inventory', { itemName: 'Rice', quantity: 0, unitPurchasePrice: 80 }));
    const sugar = await ok(admin.post('/api/v1/inventory', { itemName: 'Sugar', quantity: 10, unitPurchasePrice: 100 }));
    await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Himal', items: [{ inventoryItemId: rice.id, description: 'Rice', quantity: 100, unitPrice: 80 }], payment: { type: 'FULL', paymentMethod: 'CASH' } }));
    await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Ram', items: [
      { inventoryItemId: rice.id, description: 'Rice', quantity: 50, unitPrice: 100 },
      { inventoryItemId: sugar.id, description: 'Sugar', quantity: 4, unitPrice: 150 },
    ], payment: { type: 'FULL', paymentMethod: 'CASH' } }));
  });
  afterAll(async () => { await ctx.app.close(); });

  it('P&L: cost of goods sold counts only what left the shelf', async () => {
    const pl = (await admin.get('/api/v1/reports/profit-and-loss', period)).body;
    expect(pl.stock).toEqual({ opening: 0, added: 1000, closing: 4600 });
    expect([pl.netRevenue, pl.netPurchases, pl.costOfGoodsSold, pl.grossProfit, pl.netProfit]).toEqual([5600, 8000, 4400, 1200, 1200]);
  });

  it('Balance Sheet: stock in hand is an asset and it still balances', async () => {
    const bs = (await admin.get('/api/v1/reports/balance-sheet', { asOf: today })).body;
    const stock = bs.assets.find((a: any) => a.accountName === 'Stock in hand');
    expect(stock.balance).toBe(4600);
    expect(bs.assets.find((a: any) => a.accountName === 'Opening Stock')).toBeUndefined();
    expect([bs.retainedEarnings, bs.balanced]).toEqual([1200, true]);
  });

  it('the monthly chart agrees with the P&L', async () => {
    const months = (await admin.get('/api/v1/reports/monthly-profit', period)).body;
    expect(months.reduce((s: number, m: any) => s + m.profit, 0)).toBe(1200);
  });

  it('a day before anything was bought has no stock', async () => {
    const bs = (await admin.get('/api/v1/reports/balance-sheet', { asOf: '2020-01-01' })).body;
    expect(bs.assets).toEqual([]);
  });
});
