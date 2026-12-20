import { createTestApp, resetDb, createCompany, createUser, login, loginAs, TestContext, nepalToday } from './helpers/app';

// The plan tier decides the features (shared/plan-modules.ts); GeoInfosys can
// add extras. Plus the Settings fixes: the last admin, business type, audit
// log privacy and paging, company details.
describe('Plan packages and Settings', () => {
  let ctx: TestContext;
  const today = nepalToday();
  const company = async (name: string, planTier: string | null, extras: string[] = [], businessType = 'RETAIL') => {
    const c = await createCompany(ctx.prisma, { name, businessType, modules: extras });
    if (planTier) await ctx.prisma.company.update({ where: { id: c.id }, data: { planTier, planStatus: 'ACTIVE' } });
    return c.id;
  };
  const statuses = async (api: any) => ({
    ledger: (await api.get('/api/v1/ledger/accounts')).status,
    balanceSheet: (await api.get('/api/v1/reports/balance-sheet')).status,
    cashFlow: (await api.get('/api/v1/reports/cash-flow')).status,
    analysis: (await api.get('/api/v1/reports/analysis', { from: '2026-07-17', to: today })).status,
    fixedAssets: (await api.get('/api/v1/fixed-assets')).status,
    guarantees: (await api.get('/api/v1/bank-guarantees')).status,
    tasks: (await api.get('/api/v1/tasks')).status,
    leave: (await api.get('/api/v1/leave/types')).status, // HR (the employee list itself stays open: schools pick teachers from it)
    memos: (await api.get('/api/v1/memos')).status,
    quotations: (await api.get('/api/v1/quotations')).status,
  });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
  });
  afterAll(async () => { await ctx.app.close(); });

  it('Basic: the books and statements, not the Standard features', async () => {
    const id = await company('Basic Shop', 'BASIC');
    const admin = (await loginAs(ctx, id, 'ADMIN')).api;
    expect(await statuses(admin)).toEqual({
      ledger: 200, balanceSheet: 200, cashFlow: 403, analysis: 403, fixedAssets: 403, guarantees: 403,
      tasks: 403, leave: 403, memos: 403, quotations: 200,
    });
    const sale = await admin.post('/api/v1/sales', { dateAd: today, clientName: 'Ram', createJob: true, items: [{ description: 'x', quantity: 1, unitPrice: 10 }] });
    expect([sale.status, sale.body.message]).toEqual([403, expect.stringMatching(/Workflow isn't included in your plan/)]);
    const me = (await admin.get('/api/v1/auth/me')).body;
    expect(me.defaultCompany.effectiveModules).toEqual(expect.arrayContaining(['FINANCE_LEDGER', 'FINANCE_TRANSACTIONS', 'INVENTORY_STOCK']));
    expect(me.defaultCompany.effectiveModules).not.toContain('FINANCE_ADVANCED');
  });

  it('Standard: adds advanced finance, HR, workflow and memo', async () => {
    const admin = (await loginAs(ctx, await company('Standard Shop', 'STANDARD'), 'ADMIN')).api;
    expect(await statuses(admin)).toEqual({
      ledger: 200, balanceSheet: 200, cashFlow: 200, analysis: 200, fixedAssets: 200, guarantees: 200,
      tasks: 200, leave: 200, memos: 200, quotations: 200,
    });
    const me = (await admin.get('/api/v1/auth/me')).body;
    expect(me.defaultCompany.effectiveModules).not.toContain('AI');
  });

  it('Premium: everything, including AI', async () => {
    const admin = (await loginAs(ctx, await company('Premium Shop', 'PREMIUM'), 'ADMIN')).api;
    expect((await admin.get('/api/v1/auth/me')).body.defaultCompany.effectiveModules).toEqual(expect.arrayContaining(['AI', 'COMMUNICATION', 'WORKFLOW']));
  });

  it('extras GeoInfosys switches on come on top of the tier', async () => {
    const admin = (await loginAs(ctx, await company('Basic + Workflow', 'BASIC', ['WORKFLOW']), 'ADMIN')).api;
    expect((await admin.get('/api/v1/tasks')).status).toBe(200);
    expect((await admin.get('/api/v1/leave/types')).status).toBe(403);
  });

  it('no plan and no extras (set up before plans): unrestricted', async () => {
    const admin = (await loginAs(ctx, await company('Legacy', null), 'ADMIN')).api;
    expect(await statuses(admin)).toMatchObject({ cashFlow: 200, tasks: 200, leave: 200 });
    expect((await admin.get('/api/v1/auth/me')).body.defaultCompany.effectiveModules).toBeNull();
  });

  it('a school on Basic: fees and the books, no academics', async () => {
    const admin = (await loginAs(ctx, await company('Basic School', 'BASIC', [], 'SCHOOL'), 'ADMIN')).api;
    const mods = (await admin.get('/api/v1/auth/me')).body.defaultCompany.effectiveModules;
    expect(mods).toEqual(expect.arrayContaining(['FINANCE_FEES', 'FINANCE_LEDGER']));
    expect(mods).not.toContain('SCHOOL_ACADEMICS');
  });

  describe('Settings', () => {
    let bizId: string;
    let admin: any;
    let adminUser: any;
    beforeAll(async () => {
      bizId = await company('JBL', 'PREMIUM');
      const a = await loginAs(ctx, bizId, 'ADMIN');
      admin = a.api;
      adminUser = a.user;
    });

    it('S1: the only admin can\'t be demoted; with a second admin, they can', async () => {
      const r = await admin.patch(`/api/v1/users/${adminUser.id}/role`, { role: 'STAFF' });
      expect([r.status, r.body.message]).toEqual([400, expect.stringMatching(/only admin of this company/)]);
      const second = await createUser(ctx.prisma, bizId, 'ADMIN');
      expect((await admin.patch(`/api/v1/users/${second.id}/role`, { role: 'ACCOUNTANT' })).status).toBe(200);
    });

    it('S2: the admin can\'t change the business type or fiscal year; GeoInfosys can move the product', async () => {
      await admin.put(`/api/v1/companies/${bizId}`, { businessType: 'SCHOOL', fiscalYearStart: 'banana', name: 'JBL Retail' });
      const c = await ctx.prisma.company.findUnique({ where: { id: bizId } });
      expect([c!.businessType, c!.fiscalYearStart, c!.name]).toEqual(['RETAIL', null, 'JBL Retail']);
      const home = await company('GeoInfosys', null, [], 'SERVICES');
      const sa = await login(ctx.app, (await createUser(ctx.prisma, home, 'SUPER_ADMIN')).email);
      // Editing the client's company is work inside its data: a support session.
      expect((await sa.put(`/api/v1/companies/${bizId}`, { businessType: 'PHARMACY' }, { companyId: bizId })).status).toBe(403);
      await admin.put('/api/v1/support/access', { access: 'FULL', duration: '24h' });
      expect((await sa.post('/api/v1/support/sessions', { companyId: bizId, reason: 'Moving the client to Pharmacy' })).status).toBe(201);
      expect((await sa.put(`/api/v1/companies/${bizId}`, { businessType: 'PHARMACY' }, { companyId: bizId })).status).toBe(200);
      await admin.put('/api/v1/support/access', { access: 'OFF' });
      const moved = await ctx.prisma.company.findUnique({ where: { id: bizId } });
      expect([moved!.businessType, moved!.productLine]).toEqual(['PHARMACY', 'CLINIC_PHARMACY']);
      await ctx.prisma.company.update({ where: { id: bizId }, data: { businessType: 'RETAIL', productLine: 'TRADING' } });
    });

    it('S3: GeoInfosys support can\'t read a client\'s audit log (no support session)', async () => {
      const home = await company('GeoInfosys HQ', null, [], 'SERVICES');
      const sa = await login(ctx.app, (await createUser(ctx.prisma, home, 'SUPER_ADMIN')).email, home);
      const r = await sa.get('/api/v1/audit-logs', { companyId: bizId });
      expect([r.status, r.body.message]).toEqual([403, expect.stringMatching(/private to the client/)]);
      expect((await sa.get('/api/v1/audit-logs/modules', { companyId: bizId })).status).toBe(403);
      // Every client is private, including one GeoInfosys staff are linked to.
      expect((await sa.get('/api/v1/audit-logs', { companyId: home })).status).toBe(403);
      expect((await admin.get('/api/v1/audit-logs')).status).toBe(200);
    });

    it('S5: PAN is 9 digits, the email a real address; blank is fine', async () => {
      expect((await admin.put(`/api/v1/companies/${bizId}`, { panVat: 'abc' })).body.message).toMatch(/9 digits/);
      expect((await admin.put(`/api/v1/companies/${bizId}`, { email: 'not-an-email' })).body.message).toMatch(/valid email/);
      expect((await admin.put(`/api/v1/companies/${bizId}`, { panVat: ' 600000001 ', email: 'shop@jbl.com.np' })).status).toBe(200);
      expect((await admin.put(`/api/v1/companies/${bizId}`, { panVat: '', email: '' })).status).toBe(200);
      const c = await ctx.prisma.company.findUnique({ where: { id: bizId } });
      expect([c!.panVat, c!.email]).toEqual([null, null]);
    });

    it('S6: the audit log pages, newest first, and lists its modules', async () => {
      for (let i = 0; i < 5; i++) await admin.post('/api/v1/transactions', { dateAd: today, type: 'CASH', category: 'EXPENSE', amount: 10 + i, status: 'COMPLETED' });
      const p1 = (await admin.get('/api/v1/audit-logs', { limit: '3', page: '1' })).body;
      const p2 = (await admin.get('/api/v1/audit-logs', { limit: '3', page: '2' })).body;
      expect(p1).toHaveLength(3);
      expect(p2.length).toBeGreaterThan(0);
      expect(p1.map((x: any) => x.id)).not.toContain(p2[0].id);
      expect(new Date(p1[2].createdAt).getTime()).toBeGreaterThanOrEqual(new Date(p2[0].createdAt).getTime());
      const mods = (await admin.get('/api/v1/audit-logs/modules')).body;
      expect(mods).toEqual(expect.arrayContaining(['transactions']));
    });
  });
});
