import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, PASSWORD } from './helpers/app';

// The Inventory page's Update / Adjust Stock / Delete actions.
describe('Inventory edits', () => {
  let ctx: TestContext;
  let admin: Api;
  let adminId: string;
  let companyId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Stock Co', businessType: 'PHARMACY', modules: [] })).id;
    const login = await loginAs(ctx, companyId, 'ADMIN');
    admin = login.api;
    adminId = login.user.id;
  });
  afterAll(async () => { await ctx.app.close(); });

  const newItem = async (name: string) =>
    (await admin.post('/api/v1/inventory', { itemName: name, quantity: 10, unit: 'PCS', unitPurchasePrice: 20, unitSellingPrice: 25, lowStockThreshold: 2 })).body;

  it('prices come back as numbers the update form can send again', async () => {
    const item = await newItem('Cetamol');
    const list = (await admin.get('/api/v1/inventory')).body;
    const row = (list.data ?? list).find((i: any) => i.id === item.id);
    // What the page now sends: the listed values turned into numbers.
    const res = await admin.put(`/api/v1/inventory/${item.id}`, {
      unitPurchasePrice: Number(row.unitPurchasePrice), unitSellingPrice: Number(row.unitSellingPrice), password: PASSWORD,
    });
    expect(res.status).toBe(200);
    // Sending the listed text as-is is what failed with "must be a number".
    expect((await admin.put(`/api/v1/inventory/${item.id}`, { unitPurchasePrice: '20', password: PASSWORD })).status).toBe(400);
  });

  it('location and image can be cleared', async () => {
    const item = (await admin.post('/api/v1/inventory', { itemName: 'Gauze', quantity: 5, unit: 'PCS', stockLocation: 'Shelf A', imageUrl: '/uploads/x.png' })).body;
    expect((await admin.put(`/api/v1/inventory/${item.id}`, { stockLocation: '', imageUrl: '', password: PASSWORD })).status).toBe(200);
    const saved = await ctx.prisma.inventoryItem.findUnique({ where: { id: item.id } });
    expect([saved!.stockLocation || null, saved!.imageUrl || null]).toEqual([null, null]);
  });

  it('quantity can only change through Adjust Stock, which logs who did it', async () => {
    const item = await newItem('Strepsils');
    const put = await admin.put(`/api/v1/inventory/${item.id}`, { quantity: 99, password: PASSWORD });
    expect(put.status).toBe(400);
    expect(put.body.message).toMatch(/Adjust Stock/);
    expect(Number((await ctx.prisma.inventoryItem.findUnique({ where: { id: item.id } }))!.quantity)).toBe(10);

    const adj = await admin.patch(`/api/v1/inventory/${item.id}/adjust`, { adjustmentType: 'ADDITION', quantityChange: 5, reason: 'Recount', adjustedBy: 'someone-else' });
    expect(adj.status).toBeLessThan(300);
    const log = await ctx.prisma.inventoryAdjustment.findFirst({ where: { inventoryItemId: item.id, adjustmentType: 'ADDITION', reason: 'Recount' } });
    expect([Number(log!.quantityAfter), log!.adjustedBy]).toEqual([15, adminId]);
  });

  it('an item can be renamed; blank or duplicate names are refused, other batches may share it', async () => {
    const a = await newItem('Paracetamol');
    const b = await newItem('Brufen');
    const put = (id: string, body: object) => admin.put(`/api/v1/inventory/${id}`, { ...body, password: PASSWORD });
    expect((await put(a.id, { itemName: '  Cetamol 500  ', brand: 'Nepal Pharma', unit: 'Strip', lowStockThreshold: 3 })).status).toBe(200);
    const saved = await ctx.prisma.inventoryItem.findUnique({ where: { id: a.id } });
    expect([saved!.itemName, saved!.brand, saved!.unit, Number(saved!.lowStockThreshold), Number(saved!.quantity)]).toEqual(['Cetamol 500', 'Nepal Pharma', 'Strip', 3, 10]);
    expect((await put(a.id, { itemName: '   ' })).status).toBe(400);
    const dup = await put(b.id, { itemName: 'cetamol 500' });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toMatch(/already called/);
    // Same name, different batch: allowed.
    expect((await put(b.id, { itemName: 'Cetamol 500', batchNo: 'B-2' })).status).toBe(200);
    // Keeping its own name is fine.
    expect((await put(a.id, { itemName: 'Cetamol 500' })).status).toBe(200);
    // Two items that already share a name can still have other fields edited.
    const c = await newItem('Twin'); const d = await newItem('Twin');
    expect((await put(d.id, { itemName: 'Twin', unitSellingPrice: 40 })).status).toBe(200);
    expect(c.id).not.toBe(d.id);
  });

  it('a deleted item cannot be edited or adjusted', async () => {
    const item = await newItem('Old stock');
    expect((await admin.del(`/api/v1/inventory/${item.id}`)).status).toBeLessThan(300);
    expect((await admin.put(`/api/v1/inventory/${item.id}`, { unitSellingPrice: 30, password: PASSWORD })).status).toBe(404);
    expect((await admin.patch(`/api/v1/inventory/${item.id}/adjust`, { adjustmentType: 'ADDITION', quantityChange: 1, reason: 'x' })).status).toBe(404);
  });
});
