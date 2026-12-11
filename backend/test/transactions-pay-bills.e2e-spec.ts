import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Transactions is where bills are paid: tick bills, Full or Part. Money paid
// on the bill itself ("Paid now") shows in the same list.
describe('Paying bills from Transactions', () => {
  let ctx: TestContext;
  let admin: Api;
  let vendorId: string;
  const today = nepalToday();
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const bill = (price: number, payment?: object) => ok(admin.post('/api/v1/purchases', {
    dateAd: today, isVat: false, vendorId, vendorName: 'Hari Traders', items: [{ description: 'Paper', quantity: 1, unitPrice: price }], ...(payment ? { payment } : {}),
  }));

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const companyId = (await createCompany(ctx.prisma, { name: 'Txn Co', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    vendorId = (await ok(admin.post('/api/v1/vendors', { name: 'Hari Traders' }))).id;
  });
  afterAll(async () => { await ctx.app.close(); });

  it('pays only the ticked bill: in full, then part of another', async () => {
    const a = await bill(1000);
    const b = await bill(500);
    await ok(admin.post('/api/v1/party-payments', { kind: 'VENDOR', partyId: vendorId, amount: 500, paymentMethod: 'CASH', dateAd: today, allocations: [{ billId: b.id, amount: 500 }] }));
    await ok(admin.post('/api/v1/party-payments', { kind: 'VENDOR', partyId: vendorId, amount: 300, paymentMethod: 'CASH', dateAd: today, allocations: [{ billId: a.id, amount: 300 }] }));
    const [pa, pb] = await Promise.all([a.id, b.id].map((id) => ctx.prisma.purchaseOrder.findUnique({ where: { id } })));
    expect([Number(pa!.paidAmount), pa!.status, Number(pb!.paidAmount), pb!.status]).toEqual([300, 'PARTIALLY_PAID', 500, 'COMPLETED']);
  });

  it('refuses paying a ticked bill more than it owes', async () => {
    const c = await bill(200);
    const res = await admin.post('/api/v1/party-payments', { kind: 'VENDOR', partyId: vendorId, amount: 250, paymentMethod: 'CASH', dateAd: today, allocations: [{ billId: c.id, amount: 250 }] });
    expect(res.status).toBe(400);
  });

  it('lists money paid on the bill itself, which cannot be deleted from Transactions', async () => {
    const d = await bill(800, { type: 'PARTIAL', amount: 300, paymentMethod: 'CASH' });
    const list = await ok(admin.get('/api/v1/party-payments'));
    const onBill = list.find((p: any) => p.fromBill && p.parts.some((x: any) => x.billId === d.id));
    expect(onBill).toMatchObject({ kind: 'VENDOR', partyId: vendorId, amount: 300, fromBill: true });
    expect(list.filter((p: any) => !p.fromBill).length).toBe(2); // the two payments made in Transactions
    expect((await admin.del(`/api/v1/party-payments/${onBill.groupId}`)).status).toBe(404);
  });
});
