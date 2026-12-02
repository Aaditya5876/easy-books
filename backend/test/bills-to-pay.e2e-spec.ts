import { ScheduledTasksService } from '../src/application/services/scheduled-tasks.service';
import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Dashboard reminder: purchase bills still to pay — overdue first, then due
// in the next 7 days — with the vendor and what is still due (after TDS).
describe('Bills to pay (Dashboard)', () => {
  let ctx: TestContext;
  let admin: Api;
  const today = nepalToday();
  const day = (n: number) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const OLD = '2026-10-01';
  const bill = (vendorName: string, price: number, extra: object = {}) =>
    admin.post('/api/v1/purchases', { dateAd: OLD, isVat: false, vendorName, items: [{ description: 'Goods', quantity: 1, unitPrice: price }], ...extra });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;

    await bill('Himal Traders', 50000, { dueDate: day(-10) }); // overdue 10 days
    const part = (await bill('Sagar Dairy', 20000, { dueDate: day(-2) })).body.id; // overdue, part paid
    expect((await admin.post(`/api/v1/purchases/${part}/payment`, { amount: 5000, paymentMethod: 'CASH', dateAd: today })).status).toBe(201);
    await bill('Nepal Audit', 10000, { dueDate: day(3), tdsRate: 1.5 }); // due in 3 days, TDS kept back when paid
    await bill('Gas Suppliers', 4000, { dueDate: today }); // due today
    await bill('Later Ltd', 9000, { dueDate: day(20) }); // due later
    await bill('No Date Co', 7000); // no due date
    await bill('Paid Co', 3000, { dueDate: day(-5), payment: { type: 'FULL', paymentMethod: 'CASH' } }); // paid: never listed
  });
  afterAll(async () => { await ctx.app.close(); });

  it('overdue bills, most overdue first, with what is still due', async () => {
    const res = await admin.get('/api/v1/purchases/to-pay');
    expect(res.status).toBe(200);
    expect(res.body.overdue.map((b: any) => [b.vendorName, b.due, b.daysOverdue])).toEqual([
      ['Himal Traders', 50000, 10],
      ['Sagar Dairy', 15000, 2],
    ]);
    expect(res.body.overdue[0]).toMatchObject({ id: expect.any(String), orderNumber: expect.any(String), dueDate: expect.stringContaining(day(-10)) });
  });

  it('due in the next 7 days (today included), soonest first; the cash due is after TDS', async () => {
    const res = await admin.get('/api/v1/purchases/to-pay');
    expect(res.body.dueThisWeek.map((b: any) => [b.vendorName, b.due, b.daysLeft])).toEqual([
      ['Gas Suppliers', 4000, 0],
      ['Nepal Audit', 9850, 3],
    ]);
  });

  it('totals, including bills due later and bills with no due date', async () => {
    const res = await admin.get('/api/v1/purchases/to-pay');
    expect(res.body.totals).toEqual({
      overdue: { count: 2, amount: 65000 },
      dueThisWeek: { count: 2, amount: 13850 },
      later: { count: 1, amount: 9000 },
      noDueDate: { count: 1, amount: 7000 },
      all: { count: 6, amount: 94850 },
    });
  });

  describe('money to collect from clients (sales)', () => {
    let ramId: string;
    beforeAll(async () => {
      const sale = (clientName: string, price: number, extra: object = {}) =>
        admin.post('/api/v1/sales', { dateAd: OLD, isVat: false, clientName, items: [{ description: 'Goods', quantity: 1, unitPrice: price }], ...extra });
      ramId = (await sale('Ram Kirana', 28000, { dueDate: day(-4) })).body.id; // overdue
      await sale('Hotel Annapurna', 20000, { dueDate: day(2), tdsRate: 1.5 }); // due soon, customer keeps TDS
      await sale('Later Client', 5000, { dueDate: day(30) });
      await sale('Walk-in', 1000, { dueDate: day(-1), payment: { type: 'FULL', paymentMethod: 'CASH' } }); // paid
    });

    it('overdue and due this week, with what the client still owes (after TDS)', async () => {
      const res = await admin.get('/api/v1/sales/to-collect');
      expect(res.status).toBe(200);
      expect(res.body.overdue.map((b: any) => [b.clientName, b.due, b.daysOverdue])).toEqual([['Ram Kirana', 28000, 4]]);
      expect(res.body.overdue[0].id).toBe(ramId);
      expect(res.body.dueThisWeek.map((b: any) => [b.clientName, b.due, b.daysLeft])).toEqual([['Hotel Annapurna', 19700, 2]]);
      expect(res.body.totals.all).toEqual({ count: 3, amount: 52700 });
    });
  });

  describe('notifications (nightly)', () => {
    const tasks = () => ctx.app.get(ScheduledTasksService);
    const notes = async () => ctx.prisma.notification.findMany({ where: { type: 'BILL_DUE', user: { role: 'ADMIN' } }, orderBy: { createdAt: 'asc' } });

    it('one notification for bills to pay and one for money to collect, listing the bills', async () => {
      await tasks().notifyDueBills();
      const list = await notes();
      expect(list).toHaveLength(2);
      const pay = list.find((n) => /pay/i.test(n.title))!;
      expect(pay.title).toBe('Bills to pay: 2 overdue, 2 due soon');
      expect(pay.message).toMatch(/Himal Traders NPR 50,000 \(10 days late\)/);
      expect(pay.message).toMatch(/Gas Suppliers NPR 4,000 \(due today\)/);
      expect(pay.link).toBe('/');
      const collect = list.find((n) => /collect/i.test(n.title))!;
      expect(collect.title).toBe('Money to collect: 1 overdue, 1 due soon');
      expect(collect.message).toMatch(/Ram Kirana NPR 28,000 \(4 days late\)/);
    });

    it('running again sends nothing new — each bill is reminded once per stage', async () => {
      await tasks().notifyDueBills();
      expect(await notes()).toHaveLength(2);
    });

    it('a bill that moves from "due soon" to overdue is reminded again; a new due date starts over', async () => {
      const audit = await ctx.prisma.purchaseOrder.findFirst({ where: { vendorName: 'Nepal Audit' } });
      // Pretend time passed: its due date is now in the past.
      await ctx.prisma.purchaseOrder.update({ where: { id: audit!.id }, data: { dueDate: new Date(`${day(-1)}T00:00:00Z`) } });
      await tasks().notifyDueBills();
      const list = await notes();
      expect(list).toHaveLength(3);
      expect(list[2].title).toBe('Bills to pay: 1 overdue');
      expect(list[2].message).toMatch(/Nepal Audit/);

      // Edited to a new due date (through the app): reminders start over.
      expect((await admin.put(`/api/v1/purchases/${audit!.id}`, { dueDate: day(1) })).status).toBe(200);
      await tasks().notifyDueBills();
      const after = await notes();
      expect(after).toHaveLength(4);
      expect(after[3].title).toBe('Bills to pay: 1 due soon');
    });
  });

  it('staff cannot see it', async () => {
    const companyId = (await ctx.prisma.company.findFirst({ where: { name: 'JBL' } }))!.id;
    const staff = (await loginAs(ctx, companyId, 'STAFF')).api;
    expect((await staff.get('/api/v1/purchases/to-pay')).status).toBe(403);
  });
});
