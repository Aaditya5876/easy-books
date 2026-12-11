import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Transactions → Purchase Account / Sales Account: money paid to a vendor or
// received from a client, spread over the opening balance and bills.
describe('Party payments (Transactions)', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let vendorId: string;
  let clientId: string;
  const today = nepalToday();
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const fail = async (p: Promise<any>) => { const r = await p; return [r.status, r.body.message]; };
  const balance = async (name: string) =>
    Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);
  const purchase = (price: number, extra: Record<string, unknown> = {}) => ok(admin.post('/api/v1/purchases', {
    dateAd: today, isVat: false, vendorId, vendorName: 'Hari Traders', items: [{ description: 'Paper', quantity: 1, unitPrice: price }], ...extra,
  }));
  const sale = (price: number) => ok(admin.post('/api/v1/sales', {
    dateAd: today, isVat: false, clientId, clientName: 'Gopal Store', items: [{ description: 'Paper', quantity: 1, unitPrice: price }],
  }));
  const outstanding = (kind: string, partyId: string) => ok(admin.get('/api/v1/party-payments/outstanding', { kind, partyId }));
  const vendorDue = async () => (await ok(admin.get('/api/v1/vendors'))).find((v: any) => v.id === vendorId);
  const receipt = () => `/uploads/${companyId}_${'1'.repeat(8)}-1111-4111-8111-${'1'.repeat(12)}.jpg`;

  let bill1: any;
  let bill2: any;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'ABC Stationery', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    vendorId = (await ok(admin.post('/api/v1/vendors', { name: 'Hari Traders', openingBalance: 5000 }))).id;
    clientId = (await ok(admin.post('/api/v1/clients', { name: 'Gopal Store', openingBalance: 1500 }))).id;
    bill1 = await purchase(10000);
    bill2 = await purchase(4000);
  });
  afterAll(async () => { await ctx.app.close(); });

  it('shows what is owed: the opening balance first, then bills oldest first', async () => {
    const o = await outstanding('VENDOR', vendorId);
    expect(o.items.map((i: any) => [i.id, i.due])).toEqual([['OPENING', 5000], [bill1.id, 10000], [bill2.id, 4000]]);
    expect(o.totalDue).toBe(19000);
  });

  it('refuses paying more than is owed (no advances)', async () => {
    const [status, message] = await fail(admin.post('/api/v1/party-payments', { kind: 'VENDOR', partyId: vendorId, amount: 19001, paymentMethod: 'CASH', dateAd: today }));
    expect(status).toBe(400);
    expect(message).toContain('more than is owed');
  });

  it('auto: pays the opening balance first, then the oldest bill; ledger, bills and receipt follow', async () => {
    const cashBefore = await balance('Cash in Hand');
    const apBefore = await balance('Accounts Payable');
    const g = await ok(admin.post('/api/v1/party-payments', {
      kind: 'VENDOR', partyId: vendorId, amount: 8000, paymentMethod: 'CASH', dateAd: today, notes: 'Paid at the shop', attachments: [receipt()],
    }));
    expect(g.parts.map((p: any) => [p.billId, p.amount])).toEqual([['OPENING', 5000], [bill1.id, 3000]]);
    expect([g.amount, g.partyName, g.kind]).toEqual([8000, 'Hari Traders', 'VENDOR']);
    expect(await balance('Cash in Hand')).toBe(cashBefore - 8000);
    expect(await balance('Accounts Payable')).toBe(apBefore - 8000);
    const b1 = await ok(admin.get(`/api/v1/purchases/${bill1.id}`));
    expect([Number(b1.paidAmount), b1.status]).toEqual([3000, 'PARTIALLY_PAID']);
    expect((await vendorDue()).balance.due).toBe(11000);
    // The receipt photo is in Memo → Supporting Documents.
    const memo = (await ok(admin.get('/api/v1/memos'))).find((m: any) => (m.reference_id ?? m.referenceId) === g.groupId);
    expect(memo).toMatchObject({ category: 'supporting_doc' });
    expect(memo.doc_type ?? memo.docType).toBe('receipt');
    // The statement shows the opening-balance payment.
    const st = await ok(admin.get(`/api/v1/vendors/${vendorId}/statement`));
    expect(st.lines.filter((l: any) => l.type === 'PAYMENT').map((l: any) => l.debit)).toEqual([5000, 3000]);
    expect(st.closingBalance).toBe(11000);
    expect((await outstanding('VENDOR', vendorId)).items.map((i: any) => i.id)).toEqual([bill1.id, bill2.id]);
  });

  it('ticked bills: pays exactly those; parts must add up and not exceed each due', async () => {
    const bad = await fail(admin.post('/api/v1/party-payments', {
      kind: 'VENDOR', partyId: vendorId, amount: 4000, paymentMethod: 'CASH', dateAd: today, allocations: [{ billId: bill2.id, amount: 3000 }],
    }));
    expect(bad[0]).toBe(400);
    const over = await fail(admin.post('/api/v1/party-payments', {
      kind: 'VENDOR', partyId: vendorId, amount: 4500, paymentMethod: 'CASH', dateAd: today, allocations: [{ billId: bill2.id, amount: 4500 }],
    }));
    expect(over[0]).toBe(400);
    const g = await ok(admin.post('/api/v1/party-payments', {
      kind: 'VENDOR', partyId: vendorId, amount: 4000, paymentMethod: 'CASH', dateAd: today, allocations: [{ billId: bill2.id, amount: 4000 }],
    }));
    expect(g.parts.map((p: any) => p.billId)).toEqual([bill2.id]);
    expect((await ok(admin.get(`/api/v1/purchases/${bill2.id}`))).status).toBe('COMPLETED');
    // Deleting it puts the bill back.
    await ok(admin.del(`/api/v1/party-payments/${g.groupId}`));
    const b2 = await ok(admin.get(`/api/v1/purchases/${bill2.id}`));
    expect([Number(b2.paidAmount), b2.status]).toEqual([0, 'PENDING']);
    expect((await vendorDue()).balance.due).toBe(11000);
  });

  it('the opening balance cannot be lowered below what was paid against it', async () => {
    const [status] = await fail(admin.put(`/api/v1/vendors/${vendorId}`, { openingBalance: 4000 }));
    expect(status).toBe(400);
  });

  it('one cheque for a payment over several bills; a bounce undoes all of it', async () => {
    const bank = (await ok(admin.post('/api/v1/bank-accounts', { bankName: 'Nabil Bank', accountNumber: '001', openingBalance: 50000 }))).id;
    const g = await ok(admin.post('/api/v1/party-payments', {
      kind: 'VENDOR', partyId: vendorId, amount: 11000, paymentMethod: 'CHEQUE', referenceNumber: 'CHQ-77', bankAccountId: bank, dateAd: today,
    }));
    expect(g.parts.map((p: any) => [p.billId, p.amount])).toEqual([[bill1.id, 7000], [bill2.id, 4000]]);
    const cheques = await ctx.prisma.cheque.findMany({ where: { companyId } });
    expect(cheques.map((c) => [c.chequeNumber, Number(c.amount), c.referenceType])).toEqual([['CHQ-77', 11000, 'PARTY_PAYMENT']]);
    expect((await vendorDue()).balance.due).toBe(0);
    await ok(admin.patch(`/api/v1/cheques/${cheques[0].id}/status`, { status: 'BOUNCED' }));
    const [b1, b2] = await Promise.all([ok(admin.get(`/api/v1/purchases/${bill1.id}`)), ok(admin.get(`/api/v1/purchases/${bill2.id}`))]);
    expect([Number(b1.paidAmount), Number(b2.paidAmount)]).toEqual([3000, 0]);
    expect((await vendorDue()).balance.due).toBe(11000);
    expect(await balance('Cheques Issued (not cleared)')).toBe(0);
    // A bounced payment stays on record.
    expect((await fail(admin.del(`/api/v1/party-payments/${g.groupId}`)))[0]).toBe(400);
    expect((await ok(admin.get('/api/v1/party-payments'))).find((x: any) => x.groupId === g.groupId).voided).toBe(true);
  });

  it('a client pays their opening balance and a sale; the ledger summary agrees', async () => {
    const inv = await sale(3000);
    const g = await ok(admin.post('/api/v1/party-payments', { kind: 'CLIENT', partyId: clientId, amount: 2000, paymentMethod: 'CASH', dateAd: today }));
    expect(g.parts.map((p: any) => [p.billId, p.amount])).toEqual([['OPENING', 1500], [inv.id, 500]]);
    const st = await ok(admin.get(`/api/v1/clients/${clientId}/statement`));
    expect(st.closingBalance).toBe(2500);
    const sum = await ok(admin.get('/api/v1/reports/ledger-summary'));
    expect(sum.rows.find((r: any) => r.name === 'Gopal Store')).toMatchObject({ opening: 1500, billed: 3000, settled: 2000, closing: 2500 });
    expect(await balance('Accounts Receivable')).toBe(2500);
  });

  it('a bill with TDS: owed is the cash after TDS; paying it keeps the TDS back', async () => {
    const rent = (await ok(admin.post('/api/v1/vendors', { name: 'Sita Rentals', panVat: '609111222' }))).id;
    const bill = await ok(admin.post('/api/v1/purchases', {
      dateAd: today, isVat: false, vendorId: rent, vendorName: 'Sita Rentals', vendorPanVat: '609111222', tdsRate: 10, items: [{ description: 'Rent', quantity: 1, unitPrice: 10000 }],
    }));
    expect((await outstanding('VENDOR', rent)).items.map((i: any) => i.due)).toEqual([9000]);
    expect((await outstanding('VENDOR', rent)).totalTds).toBe(1000);
    const sita = (await ok(admin.get('/api/v1/vendors'))).find((v: any) => v.id === rent);
    expect([sita.balance.due, sita.balance.tdsLeft, sita.balance.cashDue]).toEqual([10000, 1000, 9000]);
    const g = await ok(admin.post('/api/v1/party-payments', { kind: 'VENDOR', partyId: rent, amount: 9000, paymentMethod: 'CASH', dateAd: today }));
    expect([g.amount, g.tdsAmount]).toEqual([9000, 1000]);
    expect((await ok(admin.get(`/api/v1/purchases/${bill.id}`))).status).toBe('COMPLETED');
  });

  it('nothing owed: refused', async () => {
    const other = (await ok(admin.post('/api/v1/vendors', { name: 'Ram Suppliers' }))).id;
    const [status, message] = await fail(admin.post('/api/v1/party-payments', { kind: 'VENDOR', partyId: other, amount: 100, paymentMethod: 'CASH', dateAd: today }));
    expect([status, message]).toEqual([400, 'Nothing is owed to Ram Suppliers']);
  });
});
