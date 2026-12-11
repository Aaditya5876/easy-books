import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { currentBsFiscalYear, fiscalYearAdRange } from '@easy-books/shared';

// The Ledger's party statement, one fiscal year at a time: everything before
// the year is one "Balance brought forward" line; anything after it is left out.
describe('Party statement by fiscal year', () => {
  let ctx: TestContext;
  let admin: Api;
  let vendorId: string;
  const today = nepalToday();
  const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const { startAd, endAd } = fiscalYearAdRange(currentBsFiscalYear());
  const yearFrom = localDay(startAd);
  const yearTo = localDay(endAd);
  const lastYearDay = localDay(new Date(startAd.getTime() - 30 * 86400000));
  const lastFrom = localDay(fiscalYearAdRange(`${Number(currentBsFiscalYear().split('-')[0]) - 1}-00`).startAd);
  const dayBefore = (ad: string) => new Date(new Date(`${ad}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const bill = (dateAd: string, price: number) => ok(admin.post('/api/v1/purchases', {
    dateAd, isVat: false, vendorId, vendorName: 'Hari Traders', items: [{ description: 'Paper', quantity: 1, unitPrice: price }],
  }));
  const statement = (q: Record<string, string> = {}) => ok(admin.get(`/api/v1/vendors/${vendorId}/statement`, q));

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const companyId = (await createCompany(ctx.prisma, { name: 'ABC Stationery', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    vendorId = (await ok(admin.post('/api/v1/vendors', { name: 'Hari Traders', openingBalance: 5000 }))).id;
    await bill(lastYearDay, 10000);
    await bill(today, 2000);
  });
  afterAll(async () => { await ctx.app.close(); });

  it('this year starts with the balance brought forward from last year', async () => {
    const st = await statement({ dateFrom: yearFrom, dateTo: yearTo });
    expect(st.lines.map((l: any) => [l.type, l.description, l.credit, l.balance])).toEqual([
      ['OPENING', 'Balance brought forward', 10000, 10000],
      ['OPENING', 'Opening balance', 5000, 15000],
      ['BILL', 'Purchase bill (1 items)', 2000, 17000],
    ]);
    expect(st.closingBalance).toBe(17000);
    expect(st.period).toEqual({ dateFrom: yearFrom, dateTo: yearTo });
  });

  it('last year shows only its own bill; later lines are left out', async () => {
    const st = await statement({ dateFrom: lastFrom, dateTo: dayBefore(yearFrom) });
    expect(st.lines.map((l: any) => [l.type, l.credit])).toEqual([['BILL', 10000]]);
    expect(st.closingBalance).toBe(10000);
  });

  it('without a period it is the whole history, as before', async () => {
    const st = await statement();
    expect(st.lines).toHaveLength(3);
    expect(st.closingBalance).toBe(17000);
    expect(st.period).toEqual({ dateFrom: null, dateTo: null });
  });

  it("an expense account's entries for a year add up to its P&L figure", async () => {
    await ok(admin.post('/api/v1/transactions', { dateAd: lastYearDay, type: 'CASH', category: 'EXPENSE', amount: 900, description: 'Shop rent' }));
    await ok(admin.post('/api/v1/transactions', { dateAd: today, type: 'CASH', category: 'EXPENSE', amount: 1200, description: 'Shop rent' }));
    const pl = await ok(admin.get('/api/v1/reports/profit-and-loss', { from: yearFrom, to: today }));
    expect(pl.expenses).toHaveLength(1);
    const [rent] = pl.expenses;
    const st = await ok(admin.get('/api/v1/reports/party-statement', { accountId: rent.accountId, dateFrom: yearFrom, dateTo: today }));
    expect([rent.amount, st.entries.length, st.totalDebit - st.totalCredit]).toEqual([1200, 1, 1200]);
  });

  it('the ledger summary: opening, sales / purchases, received / paid, receivable / payable per party', async () => {
    const gopal = (await ok(admin.post('/api/v1/clients', { name: 'Gopal Store', openingBalance: 1500 }))).id;
    await ok(admin.post('/api/v1/sales', {
      dateAd: today, isVat: false, clientId: gopal, clientName: 'Gopal Store', items: [{ description: 'Paper', quantity: 1, unitPrice: 3000 }],
      payment: { type: 'PARTIAL', amount: 1000, paymentMethod: 'CASH' },
    }));
    const sum = await ok(admin.get('/api/v1/reports/ledger-summary', { dateFrom: yearFrom, dateTo: yearTo }));
    const row = (name: string) => sum.rows.find((r: any) => r.name === name);
    // Hari: last year's 10,000 bill + his 5,000 opening → 15,000 owed on day one; 2,000 bought this year.
    expect(row('Hari Traders')).toMatchObject({ kind: 'VENDOR', opening: 15000, billed: 2000, settled: 0, closing: 17000 });
    expect(row('Gopal Store')).toMatchObject({ kind: 'CLIENT', opening: 1500, billed: 3000, settled: 1000, closing: 3500 });
    expect(sum.totals).toEqual({
      clients: { opening: 1500, sales: 3000, received: 1000, receivable: 3500 },
      vendors: { opening: 15000, purchases: 2000, paid: 0, payable: 17000 },
    });
    // Each party's closing is the same as its own statement's.
    expect((await statement({ dateFrom: yearFrom, dateTo: yearTo })).closingBalance).toBe(17000);
    // Last year: only the 10,000 bill.
    const last = await ok(admin.get('/api/v1/reports/ledger-summary', { dateFrom: lastFrom, dateTo: dayBefore(yearFrom) }));
    expect(last.rows.map((r: any) => [r.name, r.opening, r.billed, r.closing])).toEqual([['Hari Traders', 0, 10000, 10000]]);
  });

  it('a bad date is ignored rather than failing', async () => {
    expect((await statement({ dateFrom: 'nope' })).closingBalance).toBe(17000);
  });
});
