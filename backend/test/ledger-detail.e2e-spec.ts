import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Ledger detail: who is behind Accounts Payable / Receivable (by vendor /
// client, adding up exactly to the account), and each account's own entries
// with the party they were with — searchable and not limited to the latest 50.
describe('Ledger: party breakdown and account entries', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const acc = async (name: string) => (await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))!;
  const line = (price: number) => [{ description: 'Rice', quantity: 1, unitPrice: price }];

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;

    const himal = (await admin.post('/api/v1/vendors', { name: 'Himal Traders', openingBalance: 20000 })).body.id;
    const p1 = (await admin.post('/api/v1/purchases', { dateAd: today, isVat: true, vendorId: himal, vendorName: 'Himal Traders', items: line(100000) })).body.id;
    await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Sagar Dairy', items: line(10000) });
    expect((await admin.post(`/api/v1/purchases/${p1}/payment`, { amount: 50000, paymentMethod: 'BANK_TRANSFER', dateAd: today })).status).toBe(201);
    // An expense owed to no vendor in particular also sits in Accounts Payable.
    expect((await admin.post('/api/v1/transactions', { dateAd: today, type: 'CASH', category: 'EXPENSE', status: 'PENDING', amount: 3000, description: 'Electricity bill' })).status).toBe(201);
    // Someone already settled shows 0 and is left out of the list.
    await admin.post('/api/v1/vendors', { name: 'Old Supplier' });

    await admin.post('/api/v1/clients', { name: 'Ram Kirana', openingBalance: 5000 });
    await admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Ram Kirana', items: line(25000) });
    // 30 more small sales so the account has more entries than one page.
    for (let i = 0; i < 30; i++) {
      await admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: `Walk-in ${i}`, items: line(100), payment: { type: 'FULL', paymentMethod: 'CASH' } });
    }
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('who makes up Accounts Payable / Receivable', () => {
    it('Accounts Payable by vendor, plus what is not tied to a vendor — adding up exactly', async () => {
      const ap = await acc('Accounts Payable');
      expect(Number(ap.currentBalance)).toBe(96000); // 20,000 + 113,000 + 10,000 − 50,000 + 3,000
      const res = await admin.get(`/api/v1/ledger/accounts/${ap.id}/parties`);
      expect(res.status).toBe(200);
      expect(res.body.kind).toBe('vendor');
      expect(res.body.parties.map((p: any) => [p.name, p.balance])).toEqual([['Himal Traders', 83000], ['Sagar Dairy', 10000]]);
      expect(res.body.notLinked).toBe(3000);
      expect(res.body.total).toBe(96000);
    });

    it('Accounts Receivable by client', async () => {
      const ar = await acc('Accounts Receivable');
      const res = await admin.get(`/api/v1/ledger/accounts/${ar.id}/parties`);
      expect(res.body.kind).toBe('client');
      expect(res.body.parties.map((p: any) => [p.name, p.balance])).toEqual([['Ram Kirana', 33250]]);
      expect(res.body.notLinked).toBe(0);
      expect(res.body.total).toBe(Number(ar.currentBalance));
    });

    it('searching finds a vendor by name, even one with nothing owed', async () => {
      const ap = await acc('Accounts Payable');
      const res = await admin.get(`/api/v1/ledger/accounts/${ap.id}/parties`, { q: 'old' });
      expect(res.body.parties.map((p: any) => [p.name, p.balance])).toEqual([['Old Supplier', 0]]);
    });

    it('other accounts have no party breakdown', async () => {
      const res = await admin.get(`/api/v1/ledger/accounts/${(await acc('Purchase Expenses')).id}/parties`);
      expect(res.status).toBe(400);
    });
  });

  describe("an account's own entries", () => {
    it('every line says who it was with', async () => {
      const ap = await acc('Accounts Payable');
      const res = await admin.get(`/api/v1/ledger/accounts/${ap.id}/entries`);
      expect(res.status).toBe(200);
      const parties = res.body.entries.map((e: any) => e.partyName);
      expect(parties).toEqual(expect.arrayContaining(['Himal Traders', 'Sagar Dairy']));
      const payment = res.body.entries.find((e: any) => Number(e.debit) === 50000);
      expect(payment.partyName).toBe('Himal Traders');
      expect(payment.documentNumber).toMatch(/PO/);
      const opening = res.body.entries.find((e: any) => Number(e.credit) === 20000);
      expect(opening.partyName).toBe('Himal Traders');
      expect(res.body.total).toBe(5);
    });

    it('not limited to the latest 50 entries of the company, and paged', async () => {
      const sales = await acc('Sales Revenue');
      const first = (await admin.get(`/api/v1/ledger/accounts/${sales.id}/entries`, { pageSize: 20 })).body;
      expect(first.total).toBe(31);
      expect(first.entries).toHaveLength(20);
      const second = (await admin.get(`/api/v1/ledger/accounts/${sales.id}/entries`, { pageSize: 20, page: 2 })).body;
      expect(second.entries).toHaveLength(11);
    });

    it('search by party name or description', async () => {
      const ap = await acc('Accounts Payable');
      const byName = (await admin.get(`/api/v1/ledger/accounts/${ap.id}/entries`, { q: 'himal' })).body;
      expect(byName.entries.every((e: any) => e.partyName === 'Himal Traders')).toBe(true);
      expect(byName.total).toBe(3); // opening, bill, payment
      const byText = (await admin.get(`/api/v1/ledger/accounts/${ap.id}/entries`, { q: 'electricity' })).body;
      expect(byText.total).toBe(1);
    });

    it("another company's account is not found", async () => {
      const other = (await createCompany(ctx.prisma, { name: 'Other', businessType: 'RETAIL', modules: [] })).id;
      const otherAdmin = (await loginAs(ctx, other, 'ADMIN')).api;
      const ap = await acc('Accounts Payable');
      expect((await otherAdmin.get(`/api/v1/ledger/accounts/${ap.id}/entries`)).status).toBe(404);
      expect((await otherAdmin.get(`/api/v1/ledger/accounts/${ap.id}/parties`)).status).toBe(404);
    });
  });
});
