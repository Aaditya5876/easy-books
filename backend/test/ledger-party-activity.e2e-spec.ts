import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Ledger → Sales / Purchase Account: each party also shows what is overdue
// (and how late), its last payment and what was received this month.
describe('Ledger party activity', () => {
  let ctx: TestContext;
  let admin: Api;
  let clientId: string;
  const today = nepalToday();
  const daysAgo = (d: number) => new Date(new Date(`${today}T00:00:00Z`).getTime() - d * 86_400_000);
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const sale = (price: number) => ok(admin.post('/api/v1/sales', {
    dateAd: today, isVat: false, clientId, clientName: 'Ram Kirana', items: [{ description: 'Rice', quantity: 1, unitPrice: price }],
  }));
  const balance = async () => (await ok(admin.get('/api/v1/clients'))).find((c: any) => c.id === clientId).balance;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const companyId = (await createCompany(ctx.prisma, { name: 'Ledger Co', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    clientId = (await ok(admin.post('/api/v1/clients', { name: 'Ram Kirana', openingBalance: 2000 }))).id;
  });
  afterAll(async () => { await ctx.app.close(); });

  it('starts with nothing overdue and no payment', async () => {
    expect(await balance()).toMatchObject({ due: 2000, overdue: 0, overdueDays: 0, lastPaymentDate: null, paidThisMonth: 0 });
  });

  it('counts only bills past their due date as overdue, oldest days first', async () => {
    const late = await sale(1000);
    const later = await sale(400);
    const notYet = await sale(700);
    await ctx.prisma.salesOrder.update({ where: { id: late.id }, data: { dueDate: daysAgo(12) } });
    await ctx.prisma.salesOrder.update({ where: { id: later.id }, data: { dueDate: daysAgo(3) } });
    await ctx.prisma.salesOrder.update({ where: { id: notYet.id }, data: { dueDate: daysAgo(-5) } });
    await ok(admin.post('/api/v1/party-payments', { kind: 'CLIENT', partyId: clientId, amount: 250, paymentMethod: 'CASH', dateAd: today, allocations: [{ billId: late.id, amount: 250 }] }));
    // The opening balance has no due date, so it is never overdue.
    expect(await balance()).toMatchObject({ due: 3850, overdue: 1150, overdueDays: 12, lastPaymentDate: today, paidThisMonth: 250 });
  });

  it('counts opening-balance payments and leaves bounced ones out', async () => {
    await ok(admin.post('/api/v1/party-payments', { kind: 'CLIENT', partyId: clientId, amount: 500, paymentMethod: 'CASH', dateAd: today, allocations: [{ billId: 'OPENING', amount: 500 }] }));
    expect((await balance()).paidThisMonth).toBe(750);
    await ctx.prisma.payment.updateMany({ where: { clientId }, data: { voidedAt: new Date() } });
    expect((await balance()).paidThisMonth).toBe(250);
  });
});
