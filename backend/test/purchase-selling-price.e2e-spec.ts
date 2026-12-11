import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// A purchase line can carry the stock item's selling price (a new item made by
// the purchase would otherwise have none).
describe('Selling price from a purchase line', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const item = async (id: string) => ok(admin.get(`/api/v1/inventory/${id}`));

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'My pharmacy', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  it('sets the selling price when typed, leaves it alone when blank, refuses a negative one', async () => {
    const strepsils = (await ok(admin.post('/api/v1/inventory', { itemName: 'Strepsils', quantity: 0, unitPurchasePrice: 0, unitSellingPrice: 30, lowStockThreshold: 0 }))).id;
    const cetamol = (await ok(admin.post('/api/v1/inventory', { itemName: 'Cetamol', quantity: 0, unitPurchasePrice: 0, lowStockThreshold: 0 }))).id;
    await ok(admin.post('/api/v1/purchases', {
      dateAd: today, isVat: false, vendorName: 'Nepal Pharma',
      items: [
        { inventoryItemId: strepsils, description: 'Strepsils', quantity: 10, unitPrice: 20 },
        { inventoryItemId: cetamol, description: 'Cetamol', quantity: 50, unitPrice: 20, sellingPrice: 25 },
      ],
    }));
    const [s, c] = await Promise.all([item(strepsils), item(cetamol)]);
    expect([Number(s.unitSellingPrice), Number(s.unitPurchasePrice), Number(s.quantity)]).toEqual([30, 20, 10]);
    expect([Number(c.unitSellingPrice), Number(c.unitPurchasePrice), Number(c.quantity)]).toEqual([25, 20, 50]);

    const res = await admin.post('/api/v1/purchases', {
      dateAd: today, isVat: false, vendorName: 'Nepal Pharma', items: [{ inventoryItemId: cetamol, description: 'Cetamol', quantity: 1, unitPrice: 20, sellingPrice: -5 }],
    });
    expect([res.status, res.body.message]).toEqual([400, 'Selling price of Cetamol must be 0 or more']);
    expect(Number((await item(cetamol)).quantity)).toBe(50);
  });
});
