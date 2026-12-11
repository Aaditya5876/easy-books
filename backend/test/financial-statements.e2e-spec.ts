import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// The financial statements from the books, checked against a small month
// worked by hand:
//   bank Nabil opened with 1,00,000 · bought 10,000 + VAT on udharo from Himal,
//   paid from Nabil · sold 20,000 + VAT to Ram, cash · Ram returned 2,000 + VAT,
//   refunded in cash · rent 5,000 cash · owner put in 50,000 cash ·
//   computer 30,000 (no VAT) paid from Nabil.
describe('Financial statements', () => {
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
    await ok(admin.post('/api/v1/bank-accounts', { bankName: 'Nabil Bank', accountNumber: '001', openingBalance: 100000 }));
    const po = await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: true, vendorName: 'Himal Traders', vendorPanVat: '123456789', items: [{ description: 'Rice', quantity: 1, unitPrice: 10000 }] }));
    await ok(admin.post(`/api/v1/purchases/${po.id}/payment`, { amount: 11300, paymentMethod: 'BANK_TRANSFER', dateAd: today }));
    const sale = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Ram Kirana', clientPanVat: '987654321', items: [{ description: 'Rice', quantity: 1, unitPrice: 20000 }], payment: { type: 'FULL', paymentMethod: 'CASH' } }));
    await ok(admin.post('/api/v1/credit-notes', { salesOrderId: sale.id, dateAd: today, reason: 'Returned', amount: 2000, refund: { amount: 2260, paymentMethod: 'CASH' } }));
    await ok(admin.post('/api/v1/transactions', { dateAd: today, type: 'CASH', category: 'EXPENSE', amount: 5000, description: 'Rent' }));
    await ok(admin.post('/api/v1/transactions', { dateAd: today, type: 'CASH', category: 'INVESTMENT', amount: 50000, description: 'Owner adds money' }));
    await ok(admin.post('/api/v1/fixed-assets', { assetName: 'Computer', purchaseDateAd: today, cost: 30000, isVat: false, usefulLifeYears: 5, vendorName: 'Tech World', payment: { type: 'FULL', paymentMethod: 'BANK_TRANSFER' } }));
  });
  afterAll(async () => { await ctx.app.close(); });

  it('Profit & Loss: sales less returns, purchases, expenses, net profit', async () => {
    const pl = (await admin.get('/api/v1/reports/profit-and-loss', period)).body;
    expect(pl.revenue).toEqual([
      expect.objectContaining({ name: 'Sales Revenue', amount: 20000 }),
      expect.objectContaining({ name: 'Sales Returns', amount: -2000 }),
    ]);
    expect([pl.netRevenue, pl.netPurchases, pl.grossProfit]).toEqual([18000, 10000, 8000]);
    expect(pl.expenses).toEqual([expect.objectContaining({ name: 'General Expenses', amount: 5000 })]);
    expect(pl.netProfit).toBe(3000);
    // The computer is an asset, not an expense.
    expect(JSON.stringify(pl)).not.toMatch(/Fixed Assets/);
  });

  it('Balance Sheet: assets = liabilities + equity, with the profit not yet closed', async () => {
    const bs = (await admin.get('/api/v1/reports/balance-sheet', { asOf: today })).body;
    const val = (rows: any[], name: string) => rows.find((r) => r.accountName === name)?.balance;
    expect(val(bs.assets, 'Cash in Hand')).toBe(65340);
    expect(val(bs.assets, 'Nabil Bank (001)')).toBe(58700);
    expect(val(bs.assets, 'Fixed Assets')).toBe(30000);
    expect(val(bs.assets, 'VAT Receivable')).toBe(1300);
    expect(bs.totalAssets).toBe(155340);
    expect(val(bs.liabilities, 'VAT Payable')).toBe(2340);
    expect(val(bs.equity, 'Opening Balance Equity')).toBe(100000);
    expect(val(bs.equity, "Owner's Capital")).toBe(50000);
    expect([bs.retainedEarnings, bs.totalLiabilitiesAndEquity, bs.balanced]).toEqual([3000, 155340, true]);
    // Money comes first in the list.
    expect(bs.assets[0].accountName).toMatch(/Cash|Nabil/);
  });

  it('Trial Balance balances; a date before anything happened is empty', async () => {
    const tb = (await admin.get('/api/v1/reports/trial-balance', { asOf: today })).body;
    expect([tb.balanced, tb.totalDebit]).toEqual([true, tb.totalCredit]);
    const before = (await admin.get('/api/v1/reports/trial-balance', { asOf: '2020-01-01' })).body;
    expect(before.rows).toEqual([]);
  });

  it('Cash Flow: every bank and cash counted; the computer is investing; opening + change = closing', async () => {
    const cf = (await admin.get('/api/v1/reports/cash-flow', { dateFrom: today, dateTo: today })).body;
    const line = (k: string, label: string) => cf.lines[k].find((l: any) => l.label === label)?.amount;
    expect(line('OPERATING', 'Received from customers')).toBe(22600);
    expect(line('OPERATING', 'Refunds to customers')).toBe(-2260);
    expect(line('OPERATING', 'Paid to suppliers')).toBe(-11300);
    expect(line('OPERATING', 'General Expenses')).toBe(-5000);
    expect(cf.operating).toBe(4040);
    expect(line('INVESTING', 'Fixed assets bought / sold')).toBe(-30000);
    expect(cf.investing).toBe(-30000);
    expect(line('FINANCING', 'Money put in by the owner')).toBe(50000);
    expect(cf.financing).toBe(50000); // the owner's money; the bank's opening 1,00,000 is not a flow
    expect(cf.lines.FINANCING.map((l: any) => l.label)).toEqual(['Money put in by the owner']);
    // start 0 + balances entered 1,00,000 + change 24,040 = end 1,24,040
    expect([cf.openingCash, cf.openingBalances, cf.netChange, cf.closingCash]).toEqual([0, 100000, 24040, 124040]);
  });

  it('VAT register: sales and purchase book with the return as a minus line, and VAT to pay', async () => {
    const vat = (await admin.get('/api/v1/reports/vat-register', period)).body;
    expect(vat.sales.map((r: any) => [r.party, r.pan, r.taxable, r.vat])).toEqual([
      ['Ram Kirana', '987654321', 20000, 2600],
      ['Ram Kirana', '987654321', -2000, -260],
    ]);
    expect(vat.salesTotals).toEqual({ total: 20340, taxable: 18000, exempt: 0, export: 0, vat: 2340 });
    expect(vat.purchaseTotals).toMatchObject({ taxable: 10000, exempt: 30000, vat: 1300, customsVat: 0 });
    expect(vat.vatPayable).toBe(1040);
  });

  it('P&L by month for the charts; bad periods are refused', async () => {
    const months = (await admin.get('/api/v1/reports/monthly-profit', period)).body;
    expect(months).toHaveLength(1);
    expect(months[0]).toMatchObject({ income: 20000, expense: 17000, profit: 3000 });
    expect((await admin.get('/api/v1/reports/profit-and-loss', { from: today })).status).toBe(400);
    expect((await admin.get('/api/v1/reports/profit-and-loss', { from: today, to: '2020-01-01' })).status).toBe(400);
  });
});
