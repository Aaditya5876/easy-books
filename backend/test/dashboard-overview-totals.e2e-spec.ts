import { adToBs, bsToAd } from '@easy-books/shared';
import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext } from './helpers/app';
import { getCurrentFiscalYearRange } from '../src/application/services/dashboard.service.impl';

// The home dashboard's totals with many records: several bills on one day,
// bills either side of midnight at a BS month boundary, deleted bills, bills
// outside the fiscal year, party (memo-only) accounts and many tasks. Written
// before the totals moved into the database, so both ways must agree.
describe('Dashboard overview totals', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let o: any;

  const { startAd } = getCurrentFiscalYearRange();
  const DAY = 86_400_000;
  const at = (d: Date, h: number, m = 0) => { const x = new Date(d); x.setHours(h, m, 0, 0); return x; };
  const bsMonth = (d: Date) => adToBs(d).slice(0, 7);

  // d1 = first day of the current BS month (a month boundary), d0 = the day before.
  const today = new Date();
  const monthStart = bsToAd(`${adToBs(today).slice(0, 8)}01`);
  const d1 = monthStart.getTime() > startAd.getTime() ? monthStart : new Date(startAd.getTime() + 35 * DAY);
  const d0 = new Date(d1.getTime() - DAY);
  const early = at(d1, 0, 30); // just after midnight: the new month
  const late = at(d0, 23, 30); // just before midnight: the month before
  const beforeFy = new Date(startAd.getTime() - 2 * DAY);
  const M1 = bsMonth(early);
  const M0 = bsMonth(late);

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Busy Traders', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    const p = ctx.prisma;
    const acct = (accountName: string, accountType: any, extra: object = {}) =>
      p.ledgerAccount.create({ data: { companyId, accountName, accountType, ...extra } });
    const income = await acct('Shop Income', 'INCOME');
    const rent = await acct('Shop Rent', 'EXPENSE', { costBehavior: 'FIXED' });
    const fuel = await acct('Fuel', 'EXPENSE', { costBehavior: 'VARIABLE' });
    const purchaseExp = await acct('Purchase Expenses', 'EXPENSE', { isSystem: true });
    const party = await acct('Hari (client)', 'INCOME', { contactId: 'client-1', contactType: 'CLIENT' });
    await acct('Cash in Hand', 'ASSET', { isSystem: true, currentBalance: 777 });

    const entry = (accountId: string, dateAd: Date, debit: number, credit: number) =>
      ({ companyId, accountId, dateAd, debit, credit });
    await p.ledgerEntry.createMany({
      data: [
        entry(income.id, early, 0, 1000),
        entry(income.id, at(d1, 15), 0, 500),
        entry(income.id, late, 200, 0), // a reversal
        entry(income.id, beforeFy, 0, 9999), // last year
        entry(party.id, early, 0, 5555), // memo-only party account
        entry(rent.id, early, 300, 0),
        entry(fuel.id, late, 50, 0),
        entry(fuel.id, late, 0, 10), // refund
        entry(purchaseExp.id, early, 400, 0),
      ],
    });

    const itemA = await p.inventoryItem.create({ data: { companyId, itemName: 'Brake Pad', quantity: 5, unitPurchasePrice: 100, unitSellingPrice: 150, lowStockThreshold: 2 } });
    const itemB = await p.inventoryItem.create({ data: { companyId, itemName: 'Chain', quantity: 2, unitPurchasePrice: 300, unitSellingPrice: 400, lowStockThreshold: 2 } });
    await p.inventoryItem.create({ data: { companyId, itemName: 'Gone', quantity: 0, unitPurchasePrice: 10, unitSellingPrice: 20 } });

    let seq = 0;
    const sale = (dateAd: Date, totalAmount: number, items: { inventoryItemId?: string; description: string; quantity: number; lineTotal: number }[], extra: object = {}) =>
      p.salesOrder.create({
        data: {
          companyId, clientName: 'Walk-in', dateAd, invoiceNumber: `INV-${++seq}`, subtotal: totalAmount, totalAmount, ...extra,
          items: { create: items.map((i) => ({ ...i, unitPrice: i.lineTotal / i.quantity })) },
        },
      });
    await sale(early, 200, [{ inventoryItemId: itemA.id, description: 'Brake pad', quantity: 2, lineTotal: 200 }]);
    await sale(at(d1, 18), 150, [{ description: 'Labour', quantity: 1, lineTotal: 50 }, { inventoryItemId: itemA.id, description: 'x', quantity: 1, lineTotal: 100 }]);
    await sale(late, 80, [{ description: 'Labour', quantity: 2, lineTotal: 80 }]);
    await sale(early, 5000, [{ inventoryItemId: itemB.id, description: 'Chain', quantity: 50, lineTotal: 5000 }], { deletedAt: new Date() });
    await sale(beforeFy, 7000, [{ inventoryItemId: itemB.id, description: 'Chain', quantity: 70, lineTotal: 7000 }]);

    const purchase = (dateAd: Date, totalAmount: number, items: { inventoryItemId?: string; quantity: number; lineTotal: number }[], extra: object = {}) =>
      p.purchaseOrder.create({
        data: {
          companyId, vendorName: 'Parts Shop', dateAd, orderNumber: `PO-${++seq}`, subtotal: totalAmount, totalAmount, ...extra,
          items: { create: items.map((i) => ({ ...i, description: 'Part', unitPrice: i.lineTotal / i.quantity })) },
        },
      });
    await purchase(new Date(today.getTime() - 400 * DAY), 1000, [{ inventoryItemId: itemA.id, quantity: 10, lineTotal: 1000 }]);
    await purchase(late, 500, [{ inventoryItemId: itemA.id, quantity: 5, lineTotal: 500 }, { quantity: 1, lineTotal: 40 }]);
    await purchase(new Date(today.getTime() - 100 * DAY), 600, [{ inventoryItemId: itemB.id, quantity: 2, lineTotal: 600 }]);
    await purchase(new Date(today.getTime() - 2 * DAY), 900, [{ inventoryItemId: itemB.id, quantity: 3, lineTotal: 900 }], { deletedAt: new Date() });

    await p.transaction.createMany({
      data: [
        { companyId, dateAd: early, type: 'CASH', category: 'INCOME', amount: 100 },
        { companyId, dateAd: at(d1, 12), type: 'CASH', category: 'INCOME', amount: 25 },
        { companyId, dateAd: late, type: 'CASH', category: 'EXPENSE', amount: 30 },
        { companyId, dateAd: late, type: 'CASH', category: 'EXPENSE', amount: 999, status: 'PENDING' },
        { companyId, dateAd: beforeFy, type: 'CASH', category: 'INCOME', amount: 888 },
      ],
    });

    const quote = (remark: any, totalAmount: number, dateAd = early) =>
      p.quotation.create({ data: { companyId, clientName: 'C', dateAd, quotationNumber: `Q-${++seq}`, items: [], subtotal: totalAmount, totalAmount, remark } });
    await quote('QUOTED', 100);
    await quote('QUOTED', 50.5);
    await quote('BILLED', 300);
    await quote('BILLED', 1, beforeFy);

    // 30 open tasks with due dates (some overdue), 2 without, 3 done, 1 deleted, appointments.
    const yesterday = new Date(today.getTime() - DAY);
    const tasks: any[] = [];
    for (let i = 0; i < 30; i++) tasks.push({ companyId, title: `Job ${i}`, status: i % 2 ? 'PENDING' : 'IN_PROGRESS', dueDate: new Date(yesterday.getTime() + (i - 5) * DAY) });
    tasks.push({ companyId, title: 'No date 1', status: 'PENDING' }, { companyId, title: 'No date 2', status: 'IN_PROGRESS' });
    tasks.push(...[0, 1, 2].map((i) => ({ companyId, title: `Done ${i}`, status: 'COMPLETED', dueDate: yesterday })));
    tasks.push({ companyId, title: 'Old cancelled', status: 'CANCELLED', dueDate: yesterday });
    tasks.push({ companyId, title: 'Binned', status: 'PENDING', dueDate: yesterday, deletedAt: new Date() });
    for (let i = 0; i < 12; i++) tasks.push({ companyId, title: `Meet ${i}`, workflowType: 'APPOINTMENT', status: 'PENDING', dueDate: new Date(today.getTime() + (12 - i) * DAY) });
    tasks.push({ companyId, title: 'Past meeting', workflowType: 'APPOINTMENT', status: 'PENDING', dueDate: new Date(today.getTime() - 3 * DAY) });
    await p.task.createMany({ data: tasks });

    const res = await admin.get('/api/v1/dashboard/overview');
    expect(res.status).toBe(200);
    o = res.body;
  });
  afterAll(async () => { await ctx.app.close(); });

  it('profit and loss: this year only, party accounts left out, purchases not counted twice', () => {
    expect(o.profitLoss).toEqual({ income: 1300, expenses: 740, netProfit: 560 });
    expect(o.kpis).toMatchObject({ totalSales: 430, totalPurchase: 1100, totalExpenses: 340 });
    expect(o.expenseSplit.fixed).toBe(300);
    expect(o.expenseSplit.variable).toBe(40);
    expect(o.expenseSplit.byAccount).toEqual([{ name: 'Shop Rent', amount: 300 }, { name: 'Fuel', amount: 40 }]);
    expect(o.cashInHand).toBe(777);
    expect(o.ledgerSummary).toMatchObject({ salesCount: 3, purchaseCount: 2, expenseCount: 2, incomeAccounts: 1, expenseAccounts: 3 });
    expect(o.cashFlow).toEqual({ inflow: 125, outflow: 30 });
  });

  it('monthly rows split at midnight on the month boundary', () => {
    const byMonth = Object.fromEntries(o.monthly.map((m: any) => [m.month, m]));
    expect(byMonth[M1]).toEqual({ month: M1, sales: 350, purchase: 0, expenses: 300, inflow: 125, outflow: 0, stockPurchased: 0, stockSold: 300 });
    expect(byMonth[M0]).toMatchObject({ month: M0, sales: 80, purchase: 500, expenses: 40, inflow: 0, outflow: 30, stockPurchased: 500, stockSold: 0 });
    const months = o.monthly.map((m: any) => m.month);
    expect(months).toEqual([...months].sort());
    expect(months.every((m: string) => m >= bsMonth(startAd))).toBe(true);
  });

  it('inventory: top selling, sold value, aging by last purchase', () => {
    expect(o.inventory).toMatchObject({ totalItems: 3, lowStockCount: 1, outOfStockCount: 1, soldValueFY: 300, stockValue: 5 * 150 + 2 * 400, stockCostValue: 5 * 100 + 2 * 300 });
    expect(o.inventory.topSelling).toEqual([
      { name: 'Brake Pad', quantity: 3, amount: 300 },
      { name: 'Labour', quantity: 3, amount: 130 },
    ]);
    const daysSinceLate = Math.floor((at(today, 0).getTime() - at(late, 0).getTime()) / DAY);
    const bucketA = daysSinceLate <= 30 ? '0-30' : '31-90';
    const aging = Object.fromEntries(o.inventory.aging.map((a: any) => [a.label, a]));
    expect(aging['91-180']).toEqual({ label: '91-180', count: 1, value: 600 });
    expect(aging[bucketA].count).toBe(1);
    expect(aging[bucketA].value).toBe(500);
  });

  it('quotations by remark, this year only', () => {
    expect(o.quotations.total).toBe(3);
    expect(o.quotations.totalAmount).toBe(450.5);
    expect(o.quotations.byRemark.QUOTED).toEqual({ count: 2, amount: 150.5 });
    expect(o.quotations.byRemark.BILLED).toEqual({ count: 1, amount: 300 });
    expect(o.quotations.byRemark.CANCELLED).toEqual({ count: 0, amount: 0 });
  });

  it('tasks: counts, the 25 soonest open jobs (no date last), upcoming appointments', () => {
    expect(o.tasks).toMatchObject({ total: 49, completed: 3, cancelled: 1, inProgress: 16, incomplete: 29 });
    expect(o.tasks.overdue).toBe(7); // Job 0..5 (yesterday and before) + Past meeting
    expect(o.tasks.active).toHaveLength(25);
    const dues = o.tasks.active.map((t: any) => Date.parse(t.dueDate));
    expect(dues).toEqual([...dues].sort((a, b) => a - b));
    expect(o.tasks.active[0].title).toBe('Job 0');
    expect(o.tasks.active[0].overdue).toBe(true);
    expect(o.tasks.active.some((t: any) => t.title === 'Binned')).toBe(false);
    expect(o.tasks.appointments).toHaveLength(10);
    expect(o.tasks.appointments[0].title).toBe('Meet 11');
    expect(o.tasks.appointments.some((t: any) => t.title === 'Past meeting')).toBe(false);
  });
});
