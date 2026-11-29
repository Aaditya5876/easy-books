import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { adToBs } from '@easy-books/shared';

// The Ledger shows bills (vouchers), not just account totals: one row per
// purchase / sale, expenses, and a cash book; clicking one shows its Dr/Cr
// lines (and, for a bill, its payments' lines). Totals sit in a summary.
describe('Ledger vouchers', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const OLD_DATE = '2026-10-01';
  const line = (description: string, price: number) => [{ description, quantity: 1, unitPrice: price }];
  const list = (kind: string, query: object = {}) => admin.get('/api/v1/ledger/vouchers', { kind, ...query });
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;

    const himal = (await admin.post('/api/v1/vendors', { name: 'Himal Traders', openingBalance: 20000 })).body.id;
    // P1: old udharo VAT bill, past its due date.
    ids.p1 = (await admin.post('/api/v1/purchases', { dateAd: OLD_DATE, dueDate: '2026-10-15', vendorBillNumber: 'HT-1', isVat: true, vendorId: himal, vendorName: 'Himal Traders', items: line('Rice', 100000) })).body.id;
    // P2: milk, paid in full by cash.
    ids.p2 = (await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Sagar Dairy', items: line('Milk', 10000), payment: { type: 'FULL', paymentMethod: 'CASH' } })).body.id;
    // P3: audit fee with TDS 1.5%, then paid 11,150 in cash.
    ids.p3 = (await admin.post('/api/v1/purchases', { dateAd: today, isVat: true, tdsRate: 1.5, vendorName: 'Nepal Audit', items: line('Audit fee', 10000) })).body.id;
    expect((await admin.post(`/api/v1/purchases/${ids.p3}/payment`, { amount: 11150, paymentMethod: 'CASH', dateAd: today })).status).toBe(201);

    ids.s1 = (await admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Ram Kirana', items: line('Rice', 25000) })).body.id;
    ids.s2 = (await admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Walk-in', items: line('Milk', 2400), payment: { type: 'FULL', paymentMethod: 'CASH' } })).body.id;

    const rent = (await admin.post('/api/v1/ledger/accounts', { accountName: 'Shop Rent', accountType: 'EXPENSE' })).body.id;
    expect((await admin.post('/api/v1/transactions', { dateAd: today, type: 'CASH', category: 'EXPENSE', status: 'COMPLETED', amount: 15000, description: 'Shop rent', debitAccountId: rent })).status).toBe(201);
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('purchase bills', () => {
    it('one row per bill, newest first, with amount, VAT, TDS, paid, due and status', async () => {
      const res = await list('PURCHASE');
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(3);
      expect(res.body.rows.map((r: any) => r.party)).toEqual(['Nepal Audit', 'Sagar Dairy', 'Himal Traders']);
      const p1 = res.body.rows.find((r: any) => r.id === ids.p1);
      expect(p1).toMatchObject({ refType: 'PURCHASE_ORDER', vendorBillNumber: 'HT-1', amount: 100000, vat: 13000, tds: 0, total: 113000, paid: 0, due: 113000, status: 'OVERDUE' });
      expect(res.body.rows.find((r: any) => r.id === ids.p3)).toMatchObject({ amount: 10000, vat: 1300, tds: 150, total: 11300, paid: 11300, due: 0, status: 'PAID' });
      expect(res.body.rows.find((r: any) => r.id === ids.p2)).toMatchObject({ total: 10000, due: 0, status: 'PAID' });
    });

    it('totals at the top are the purchase accounts', async () => {
      expect((await list('PURCHASE')).body.summary).toEqual({ purchases: 120000, vatToClaim: 14300, toPay: 133000, tdsToDeposit: 150 });
    });

    it('filters: status, vendor / bill no. search, Nepali month', async () => {
      expect((await list('PURCHASE', { status: 'OVERDUE' })).body.rows.map((r: any) => r.id)).toEqual([ids.p1]);
      expect((await list('PURCHASE', { status: 'PAID' })).body.total).toBe(2);
      expect((await list('PURCHASE', { q: 'ht-1' })).body.rows.map((r: any) => r.id)).toEqual([ids.p1]);
      expect((await list('PURCHASE', { q: 'sagar' })).body.rows.map((r: any) => r.id)).toEqual([ids.p2]);
      const month = adToBs(new Date(`${OLD_DATE}T00:00:00Z`)).slice(0, 7);
      expect((await list('PURCHASE', { month })).body.rows.map((r: any) => r.id)).toEqual([ids.p1]);
    });

    it("clicking a bill shows its Dr/Cr lines, balanced", async () => {
      const res = await admin.get('/api/v1/ledger/vouchers/detail', { refType: 'PURCHASE_ORDER', refId: ids.p1 });
      expect(res.status).toBe(200);
      expect(res.body.lines.map((l: any) => [l.account, l.debit, l.credit])).toEqual([
        ['Purchase Expenses', 100000, 0],
        ['VAT Receivable', 13000, 0],
        ['Accounts Payable', 0, 113000],
      ]);
      expect(res.body.totals).toEqual({ debit: 113000, credit: 113000 });
      expect(res.body.payments).toEqual([]);
    });

    it("…and each payment's lines, with the TDS kept back", async () => {
      const res = await admin.get('/api/v1/ledger/vouchers/detail', { refType: 'PURCHASE_ORDER', refId: ids.p3 });
      expect(res.body.payments).toHaveLength(1);
      expect(res.body.payments[0]).toMatchObject({ amount: 11150, tds: 150, method: 'CASH' });
      expect(res.body.payments[0].lines.map((l: any) => [l.account, l.debit, l.credit])).toEqual([
        ['Accounts Payable', 11300, 0],
        ['Cash in Hand', 0, 11150],
        ['TDS Payable', 0, 150],
      ]);
    });
  });

  describe('sales bills', () => {
    it('one row per bill and the sales totals', async () => {
      const res = await list('SALES');
      expect(res.body.rows.map((r: any) => [r.party, r.total, r.due, r.status])).toEqual([
        ['Walk-in', 2400, 0, 'PAID'],
        ['Ram Kirana', 28250, 28250, 'UNPAID'],
      ]);
      expect(res.body.summary).toEqual({ sales: 27400, vatToPay: 3250, toCollect: 28250 });
    });
  });

  describe('expenses and the cash book', () => {
    it('expenses: one row per expense (purchases are in the Purchase tab)', async () => {
      const res = await list('EXPENSE');
      expect(res.body.rows.map((r: any) => [r.account, r.description, r.amount])).toEqual([['Shop Rent', 'Shop rent', 15000]]);
      expect(res.body.summary).toEqual({ expenses: 15000 });
    });

    it('cash book: every movement of cash / bank with in, out and running balance', async () => {
      const res = await list('CASH');
      expect(res.body.total).toBe(4);
      const moves = res.body.rows.map((r: any) => [r.party, r.in, r.out]);
      expect(moves).toEqual(expect.arrayContaining([
        ['Sagar Dairy', 0, 10000], ['Nepal Audit', 0, 11150], ['Walk-in', 2400, 0], [null, 0, 15000],
      ]));
      expect(res.body.summary).toEqual({ cash: -33750, bank: 0, wallet: 0 });
      const paged = (await list('CASH', { pageSize: 2 })).body;
      expect([paged.total, paged.rows.length]).toEqual([4, 2]);
    });

    it('a cash book line opens its voucher', async () => {
      const rentLine = (await list('CASH')).body.rows.find((r: any) => r.out === 15000);
      const res = await admin.get('/api/v1/ledger/vouchers/detail', { refType: rentLine.refType, refId: rentLine.refId });
      expect(res.body.lines.map((l: any) => [l.account, l.debit, l.credit])).toEqual([
        ['Shop Rent', 15000, 0],
        ['Cash in Hand', 0, 15000],
      ]);
    });
  });

  it('bad kind is refused; another company sees nothing of ours', async () => {
    expect((await list('NOPE')).status).toBe(400);
    const other = (await createCompany(ctx.prisma, { name: 'Other', businessType: 'RETAIL', modules: [] })).id;
    const otherAdmin = (await loginAs(ctx, other, 'ADMIN')).api;
    expect((await otherAdmin.get('/api/v1/ledger/vouchers', { kind: 'PURCHASE' })).body.total).toBe(0);
    expect((await otherAdmin.get('/api/v1/ledger/vouchers/detail', { refType: 'PURCHASE_ORDER', refId: ids.p1 })).status).toBe(404);
  });
});
