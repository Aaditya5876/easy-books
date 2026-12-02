import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday, PASSWORD } from './helpers/app';
import { ledgerTotals } from './helpers/school';
import { currentBsFiscalYear, fiscalYearAdRange } from '@easy-books/shared';

// Closing a fiscal year: only that year's income and expenses go to Retained
// Earnings (dated on its last day), years close in order, a closed year is
// locked, reopening restores that year (not this one), and bill numbers
// restart at 0001 every year for each series on its own.
describe('Fiscal year', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const fyLabel = (start: number) => `${start}-${String(start + 1).slice(-2)}`;
  const cur = currentBsFiscalYear();
  const curStart = parseInt(cur.split('-')[0], 10);
  const prev = fyLabel(curStart - 1);
  const older = fyLabel(curStart - 2);
  const dayIn = (fy: string, n = 10) => {
    const d = fiscalYearAdRange(fy).startAd;
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n));
    return x.toISOString().slice(0, 10);
  };
  const bal = async (name: string) => Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);
  const income = (dateAd: string, amount: number) => admin.post('/api/v1/transactions', { dateAd, type: 'CASH', category: 'INCOME', amount, description: 'Income' });
  const close = (fiscalYear: string) => admin.post('/api/v1/fiscal-year/close', { companyId, fiscalYear, password: PASSWORD });
  const reopen = (fiscalYear: string) => admin.post('/api/v1/fiscal-year/reopen', { companyId, fiscalYear, password: PASSWORD });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    await income(dayIn(older), 700);   // two years ago
    await income(dayIn(prev), 1000);   // last year
    await income(today, 5000);         // this year
  });
  afterAll(async () => { await ctx.app.close(); });

  it('years close in order: the oldest one is offered first, with only its own profit', async () => {
    const st = (await admin.get('/api/v1/fiscal-year/status')).body;
    expect(st.preview).toEqual({ fiscalYear: older, totalIncome: 700, totalExpense: 0, netProfit: 700 });
    const res = await close(prev);
    expect([res.status, res.body.message]).toEqual([400, `Close ${older} first — years are closed in order`]);
  });

  it('closing a year moves only that year’s income, dated on its last day', async () => {
    expect((await close(older)).status).toBe(201);
    const st = (await admin.get('/api/v1/fiscal-year/status')).body;
    expect(st.preview).toEqual({ fiscalYear: prev, totalIncome: 1000, totalExpense: 0, netProfit: 1000 });
    const res = await close(prev);
    expect([res.status, res.body.totalIncome]).toEqual([201, 1000]);
    expect(await bal('Retained Earnings')).toBe(1700);
    // This year's 5,000 is still this year's income.
    expect(await bal('Other Income')).toBe(5000);
    const entries = await ctx.prisma.ledgerEntry.findMany({ where: { companyId, referenceType: 'FISCAL_YEAR_CLOSE' } });
    const { endAd } = fiscalYearAdRange(prev);
    expect(entries.filter((e) => e.dateAd > fiscalYearAdRange(older).endAd).every((e) => e.dateAd.getTime() === endAd.getTime())).toBe(true);
    const t = await ledgerTotals(admin);
    expect(t.debit).toBeCloseTo(t.credit, 2);
  });

  it('a closed year is locked: nothing dated in it can be added or removed', async () => {
    const res = await income(dayIn(prev, 20), 300);
    expect([res.status, res.body.message]).toEqual([400, `Fiscal year ${prev} is closed — reopen it in Settings → Fiscal Year to change anything dated in it`]);
    const bill = await admin.post('/api/v1/purchases', { dateAd: dayIn(prev, 20), isVat: false, vendorName: 'Himal', items: [{ description: 'x', quantity: 1, unitPrice: 100 }] });
    expect(bill.status).toBe(400);
    // Today's entries are fine.
    expect((await income(today, 50)).status).toBe(201);
  });

  it('only the latest closed year can be reopened; its reversal is dated in that year', async () => {
    expect((await reopen(older)).body.message).toBe(`Reopen ${prev} first — only the latest closed year can be reopened`);
    const st = (await admin.get('/api/v1/fiscal-year/status')).body;
    expect(st.closedYears.map((y: any) => [y.fiscalYear, y.canReopen])).toEqual([[prev, true], [older, false]]);
    expect((await reopen(prev)).status).toBe(201);
    expect(await bal('Retained Earnings')).toBe(700);
    const rev = await ctx.prisma.ledgerEntry.findMany({ where: { companyId, referenceType: 'FISCAL_YEAR_CLOSE_REOPEN' } });
    expect(rev.every((e) => e.dateAd.getTime() === fiscalYearAdRange(prev).endAd.getTime())).toBe(true);
    // Open again: entries dated in it are accepted, and it can be closed again.
    expect((await income(dayIn(prev, 20), 300)).status).toBe(201);
    const again = await close(prev);
    expect([again.status, again.body.totalIncome]).toEqual([201, 1300]);
  });

  it('bill numbers restart at 0001 each fiscal year, each series on its own', async () => {
    // Last year ended at sale #50 and purchase #30; the sale series already started this year.
    await ctx.prisma.company.update({
      where: { id: companyId },
      data: { invoiceSequence: 50, purchaseSequence: 30, invoiceSequenceFy: prev, purchaseSequenceFy: prev, sequenceFiscalYear: prev },
    });
    const line = [{ description: 'x', quantity: 1, unitPrice: 100 }];
    const sale = await admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'A', items: line, payment: { type: 'FULL', paymentMethod: 'CASH' } });
    const purchase = await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'B', items: line });
    expect([sale.body.invoiceNumber, purchase.body.orderNumber]).toEqual([`INV/${cur}/0001`, `PO/${cur}/0001`]);
    const purchase2 = await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'B', items: line });
    expect(purchase2.body.orderNumber).toBe(`PO/${cur}/0002`);
  });
});
