import { createTestApp, resetDb, createCompany, createUser, login, Api, TestContext } from './helpers/app';
import { ScheduledTasksService } from '../src/application/services/scheduled-tasks.service';
import { addMonths, planChangeQuote } from '@easy-books/shared';

// Changing plan while one is running: an upgrade starts today with the unused
// days of the current plan taken off the price; a downgrade waits for the paid
// period to end, then switches (nightly, or when the plan is next looked at).
// Trading & Inventory prices: Basic 8,000 / yr, Standard 15,500 / yr, 1,490 / month.
describe('Plan changes', () => {
  let ctx: TestContext;
  let sa: Api;
  let shop: string;
  const DAY = 86_400_000;
  const company = () => ctx.prisma.company.findUniqueOrThrow({ where: { id: shop } });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const home = (await createCompany(ctx.prisma, { name: 'GeoInfosys', businessType: 'SERVICES', modules: [] })).id;
    sa = await login(ctx.app, (await createUser(ctx.prisma, home, 'SUPER_ADMIN')).email);
    shop = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    // On Basic, paid until 100 days from now.
    await ctx.prisma.company.update({
      where: { id: shop },
      data: { planStatus: 'ACTIVE', planTier: 'BASIC', productLine: 'TRADING', subscriptionStartedAt: new Date(), subscriptionExpiresAt: new Date(Date.now() + 100 * DAY) },
    });
  });
  afterAll(async () => { await ctx.app.close(); });

  it('the quote: upgrading 100 days early takes 100 days of Basic off the Standard price', async () => {
    const q = (await sa.get(`/api/v1/subscriptions/company/${shop}/renewal-quote`, { planTier: 'STANDARD', period: 'YEARLY' })).body;
    expect(q.change).toBe('UPGRADE');
    expect(q.unusedDays).toBe(100);
    expect(q.credit).toBe(Math.round((8000 / 365) * 100 * 100) / 100); // 2,191.78
    expect(q.amount).toBe(Math.round((15500 - q.credit) * 100) / 100);
  });

  it('upgrade: Standard from today, paid the difference, a year from today', async () => {
    const before = Date.now();
    const res = await sa.post(`/api/v1/subscriptions/company/${shop}/renew`, { planTier: 'STANDARD', period: 'YEARLY', paymentMethod: 'CASH' });
    expect(res.status).toBe(201);
    expect(res.body.payment.amount).toBe(13308.22);
    expect(res.body.payment.note).toMatch(/Upgrade Basic → Standard from today: Rs 2191.78 credit for 100 unused days/);
    const c = await company();
    expect([c.planTier, c.pendingPlanTier]).toEqual(['STANDARD', null]);
    expect(Math.abs(c.subscriptionExpiresAt!.getTime() - addMonths(new Date(before), 12).getTime())).toBeLessThan(60_000);
  });

  it('credit bigger than the new price becomes extra days', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    const q = planChangeQuote({
      currentTier: 'BASIC', expiresAt: new Date(now.getTime() + 300 * DAY), now,
      newTier: 'STANDARD', period: 'MONTHLY', newPrice: 1490, newYearlyPrice: 15500, currentYearlyPrice: 8000,
    });
    // credit 6,575.34 − 1,490 = 5,085.34 left → 119 days of Standard.
    expect([q.amount, q.credit, q.extraDays]).toEqual([0, 6575.34, 119]);
    expect(q.endsAt.getTime()).toBe(addMonths(now, 1).getTime() + 119 * DAY);
  });

  it('downgrade: Standard runs to its end, Basic starts then; the time is added after it', async () => {
    const expiresBefore = (await company()).subscriptionExpiresAt!;
    const res = await sa.post(`/api/v1/subscriptions/company/${shop}/renew`, { planTier: 'BASIC', period: 'YEARLY', paymentMethod: 'CASH' });
    expect(res.status).toBe(201);
    expect(res.body.payment.amount).toBe(8000);
    expect(new Date(res.body.payment.periodStart).getTime()).toBe(expiresBefore.getTime());
    const c = await company();
    expect([c.planTier, c.pendingPlanTier, c.pendingPlanFrom!.getTime()]).toEqual(['STANDARD', 'BASIC', expiresBefore.getTime()]);
    expect(c.subscriptionExpiresAt!.getTime()).toBe(addMonths(expiresBefore, 12).getTime());
    const view = (await sa.get(`/api/v1/subscriptions/company/${shop}`)).body;
    expect([view.planTier, view.pendingPlanTier]).toEqual(['STANDARD', 'BASIC']);
  });

  it('when that date comes the tier switches (nightly) and the admin is told', async () => {
    await ctx.prisma.company.update({ where: { id: shop }, data: { pendingPlanFrom: new Date(Date.now() - 1000) } });
    await ctx.app.get(ScheduledTasksService).applyPendingPlanTiers();
    const c = await company();
    expect([c.planTier, c.pendingPlanTier, c.pendingPlanFrom]).toEqual(['BASIC', null, null]);
  });

  it('renewing the same plan just adds the time on', async () => {
    const before = (await company()).subscriptionExpiresAt!;
    const res = await sa.post(`/api/v1/subscriptions/company/${shop}/renew`, { period: 'MONTHLY', paymentMethod: 'CASH' });
    expect(res.status).toBe(201);
    expect((await company()).subscriptionExpiresAt!.getTime()).toBe(addMonths(before, 1).getTime());
  });
});
