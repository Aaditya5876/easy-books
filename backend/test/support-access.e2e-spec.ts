import { createTestApp, resetDb, createCompany, createUser, loginAs, login, Api, TestContext, nepalToday, sent } from './helpers/app';

// Client data is private: GeoInfosys's SUPER_ADMIN runs the platform (clients,
// plans, renewals) but opens a client's records only inside a support session —
// with the client's permission, or a logged emergency the client is told about.
describe('Support access: client data is private to the client', () => {
  let ctx: TestContext;
  let companyId: string;
  let admin: Api;
  let sa: Api; // SUPER_ADMIN, requests scoped to the client company
  let saId: string;
  const today = nepalToday();
  const REASON = 'Trial balance not matching, ticket 12';

  const startSession = (body: object = {}) => sa.post('/api/v1/support/sessions', { reason: REASON, ...body });
  const setAccess = (access: string, duration = '24h', as: Api = admin) => as.put('/api/v1/support/access', { access, duration });
  const sale = (api: Api) => api.post('/api/v1/sales', {
    dateAd: today, isVat: false, clientName: 'Hari', items: [{ description: 'Rice', quantity: 1, unitPrice: 100 }],
  });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Gopal Store', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    const s = await loginAs(ctx, companyId, 'SUPER_ADMIN');
    sa = s.api;
    saId = s.user.id;
  });
  afterAll(async () => { await ctx.app.close(); });

  beforeEach(async () => {
    await ctx.prisma.supportSession.deleteMany({});
    await ctx.prisma.company.update({ where: { id: companyId }, data: { supportAccess: 'OFF', supportAccessUntil: null } });
  });

  describe('without a support session', () => {
    it('the super admin cannot open any of the client\'s records or files', async () => {
      const res = await sa.get('/api/v1/sales');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('SUPPORT_SESSION_REQUIRED');
      expect((await sa.get('/api/v1/clients')).status).toBe(403);
      expect((await sa.get(`/api/v1/companies/${companyId}`)).status).toBe(403);
      expect((await sale(sa)).status).toBe(403);
      const file = await sa.agent.get(`/uploads/${companyId}_0f0f0f0f-0000-4000-8000-000000000001.png`);
      expect(file.status).toBe(403);
    });

    it('a company route without a companyId is refused, not run across every company', async () => {
      const bare = await login(ctx.app, (await ctx.prisma.user.findUnique({ where: { id: saId } }))!.email);
      expect((await bare.get('/api/v1/sales')).status).toBe(400);
    });

    it('platform work still works: client list, plans, suspend, password reset of a client login', async () => {
      const bare = await login(ctx.app, (await ctx.prisma.user.findUnique({ where: { id: saId } }))!.email);
      const all = await bare.get('/api/v1/companies/all');
      expect(all.status).toBe(200);
      const row = all.body.find((c: any) => c.id === companyId);
      expect(row.supportAccess).toBe('OFF');
      expect((await bare.get('/api/v1/subscriptions/prices')).status).toBe(200);
      expect((await bare.patch(`/api/v1/companies/${companyId}/active`, { isActive: true })).status).toBeLessThan(300);
      const clientAdmin = await createUser(ctx.prisma, companyId, 'ADMIN');
      const reset = await bare.post(`/api/v1/users/${clientAdmin.id}/reset-password`, {}, { companyId });
      expect(reset.status).toBe(201);
      // The client is told GeoInfosys reset a login.
      const note = await ctx.prisma.notification.findFirst({ where: { companyId, type: 'SUPPORT_ACCESS', title: { contains: 'password' } } });
      expect(note).not.toBeNull();
    });
  });

  describe('the client controls permission', () => {
    it('only the company admin can turn it on or off', async () => {
      expect((await setAccess('VIEW', '24h', (await loginAs(ctx, companyId, 'ACCOUNTANT')).api)).status).toBe(403);
      expect((await setAccess('VIEW', '24h', (await loginAs(ctx, companyId, 'STAFF')).api)).status).toBe(403);
      const res = await setAccess('VIEW', '24h');
      expect(res.status).toBe(200);
      expect(res.body.access).toBe('VIEW');
      const hours = (new Date(res.body.until).getTime() - Date.now()) / 3600e3;
      expect(hours).toBeGreaterThan(23.9);
      expect(hours).toBeLessThanOrEqual(24);
      const week = await setAccess('FULL', '7d');
      expect((new Date(week.body.until).getTime() - Date.now()) / 86400e3).toBeCloseTo(7, 1);
      const open = await setAccess('VIEW', 'untilOff');
      expect(open.body.until).toBeNull();
      expect((await setAccess('VIEW', 'forever')).status).toBe(400);
      expect((await setAccess('ALL')).status).toBe(400);
      const got = await admin.get('/api/v1/support/access');
      expect(got.body).toMatchObject({ access: 'VIEW', until: null });
    });

    it('the super admin cannot give themselves permission, even inside a session', async () => {
      expect((await setAccess('FULL', '7d', sa)).status).toBe(403);
      await setAccess('FULL', '24h');
      expect((await startSession()).status).toBe(201);
      expect((await setAccess('FULL', 'untilOff', sa)).status).toBe(403);
    });

    it('GeoInfosys is told when access is allowed', async () => {
      await setAccess('VIEW', '24h');
      const note = await ctx.prisma.notification.findFirst({ where: { userId: saId, type: 'SUPPORT_ACCESS' }, orderBy: { createdAt: 'desc' } });
      expect(note?.message).toMatch(/Gopal Store/);
    });
  });

  describe('a support session', () => {
    it('needs the client\'s permission and a real reason', async () => {
      const none = await startSession();
      expect(none.status).toBe(403);
      expect(none.body.message).toMatch(/not allowed support access/);
      await setAccess('VIEW');
      expect((await startSession({ reason: 'fix' })).status).toBe(400);
      await ctx.prisma.company.update({ where: { id: companyId }, data: { supportAccessUntil: new Date(Date.now() - 1000) } });
      expect((await startSession()).status).toBe(403); // permission ran out
    });

    it('view only: reads work, changes are refused; the client admin is told', async () => {
      await setAccess('VIEW');
      sent.mail.length = 0;
      const s = await startSession();
      expect(s.status).toBe(201);
      expect(s.body).toMatchObject({ kind: 'GRANTED', level: 'VIEW', reason: REASON });
      const hours = (new Date(s.body.expiresAt).getTime() - Date.now()) / 3600e3;
      expect(hours).toBeLessThanOrEqual(4);
      expect(hours).toBeGreaterThan(3.9);
      expect((await sa.get('/api/v1/sales')).status).toBe(200);
      expect((await sa.get(`/api/v1/companies/${companyId}`)).status).toBe(200);
      const write = await sale(sa);
      expect(write.status).toBe(403);
      expect(write.body.code).toBe('SUPPORT_VIEW_ONLY');
      const note = await ctx.prisma.notification.findFirst({ where: { companyId, type: 'SUPPORT_ACCESS', userId: { not: saId } }, orderBy: { createdAt: 'desc' } });
      expect(note?.message).toContain(REASON);
      expect(sent.mail.some((m) => String(m[1]).includes('support'))).toBe(true);
    });

    it('view and fix: changes work; a session ends with the permission, or at 4 hours', async () => {
      await setAccess('FULL', '24h');
      const s = await startSession();
      expect(s.body.level).toBe('FULL');
      expect((await sale(sa)).status).toBe(201);
      // permission shorter than 4 hours caps the session
      await setAccess('FULL', '24h');
      await ctx.prisma.company.update({ where: { id: companyId }, data: { supportAccessUntil: new Date(Date.now() + 3600e3) } });
      const short = await startSession();
      expect((new Date(short.body.expiresAt).getTime() - Date.now()) / 3600e3).toBeLessThanOrEqual(1);
      // a session past its end is closed
      await ctx.prisma.supportSession.update({ where: { id: short.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await sa.get('/api/v1/sales')).status).toBe(403);
    });

    it('turning permission off ends access at once', async () => {
      await setAccess('FULL', 'untilOff');
      const s = await startSession();
      expect((await sa.get('/api/v1/sales')).status).toBe(200);
      await setAccess('OFF');
      expect((await sa.get('/api/v1/sales')).status).toBe(403);
      const row = await ctx.prisma.supportSession.findUnique({ where: { id: s.body.id } });
      expect(row?.endedAt).not.toBeNull();
    });

    it('the super admin can end it; the current session is shown for the banner', async () => {
      await setAccess('VIEW');
      const s = await startSession();
      const cur = await sa.get('/api/v1/support/sessions/current');
      expect(cur.body).toMatchObject({ id: s.body.id, companyName: 'Gopal Store' });
      expect((await sa.post(`/api/v1/support/sessions/${s.body.id}/end`)).status).toBe(201);
      expect((await sa.get('/api/v1/sales')).status).toBe(403);
      expect((await sa.get('/api/v1/support/sessions/current')).body).toEqual({});
    });
  });

  describe('asking the client for access: the admin accepts or rejects', () => {
    const ask = (body: object = {}) => sa.post('/api/v1/support/requests', { reason: REASON, level: 'FULL', duration: '24h', ...body });
    const pending = () => ctx.prisma.supportAccessRequest.findFirst({ where: { companyId, status: 'PENDING' } });
    beforeEach(async () => { await ctx.prisma.supportAccessRequest.deleteMany({}); });

    it('the client admin gets a notification and an email with what is asked and why; nothing is opened', async () => {
      const clientAdmin = await createUser(ctx.prisma, companyId, 'ADMIN');
      sent.mail.length = 0;
      const res = await ask();
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'PENDING', level: 'FULL', duration: '24h', reason: REASON });
      const note = await ctx.prisma.notification.findFirst({
        where: { companyId, userId: clientAdmin.id, type: 'SUPPORT_ACCESS', title: { contains: 'asks' } },
      });
      expect(note!.message).toContain(REASON);
      expect(note!.message).toContain('view and fix');
      expect(note!.link).toBe('/settings?tab=security');
      expect(sent.mail.some((m) => String(m[0]) === clientAdmin.email && String(m[2]).includes(REASON))).toBe(true);
      expect((await sa.get('/api/v1/sales')).status).toBe(403);
      expect(await ctx.prisma.supportSession.count({ where: { companyId } })).toBe(0);
    });

    it('checks the reason, the access asked for and how long; only GeoInfosys can ask', async () => {
      expect((await ask({ reason: 'help' })).status).toBe(400);
      expect((await ask({ level: 'ALL' })).status).toBe(400);
      expect((await ask({ duration: 'untilOff' })).status).toBe(400);
      expect((await admin.post('/api/v1/support/requests', { reason: REASON, level: 'VIEW', duration: '24h' })).status).toBe(403);
      expect((await ask({ companyId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    });

    it('one waiting request at a time; GeoInfosys sees it is waiting', async () => {
      expect((await ask()).status).toBe(201);
      expect((await ask({ level: 'VIEW' })).status).toBe(409);
      const res = await sa.get('/api/v1/support/requests/pending');
      expect(res.status).toBe(200);
      expect(res.body.request).toMatchObject({ status: 'PENDING', level: 'FULL' });
    });

    it('accept: access opens exactly as asked, it is recorded, and GeoInfosys is told', async () => {
      await ask({ level: 'VIEW', duration: '7d' });
      const list = await admin.get('/api/v1/support/requests');
      expect(list.status).toBe(200);
      const req = list.body.find((r: any) => r.status === 'PENDING');
      const res = await admin.post(`/api/v1/support/requests/${req.id}/accept`, {});
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('ACCEPTED');
      const access = await admin.get('/api/v1/support/access');
      expect(access.body.access).toBe('VIEW');
      const days = (new Date(access.body.until).getTime() - Date.now()) / 86400e3;
      expect(days).toBeGreaterThan(6.9);
      expect(days).toBeLessThanOrEqual(7);
      const change = await ctx.prisma.supportAccessChange.findFirst({ where: { companyId }, orderBy: { createdAt: 'desc' } });
      expect(change!.access).toBe('VIEW');
      const note = await ctx.prisma.notification.findFirst({ where: { userId: saId, type: 'SUPPORT_ACCESS', title: { contains: 'accepted' } } });
      expect(note).not.toBeNull();
      expect((await startSession()).status).toBe(201);
      expect((await sa.get('/api/v1/support/requests/pending')).body.request).toBeNull();
    });

    it('reject: nothing opens and GeoInfosys is told', async () => {
      await ask();
      const req = await pending();
      const res = await admin.post(`/api/v1/support/requests/${req!.id}/reject`, {});
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('REJECTED');
      expect((await admin.get('/api/v1/support/access')).body.access).toBe('OFF');
      const note = await ctx.prisma.notification.findFirst({ where: { userId: saId, type: 'SUPPORT_ACCESS', title: { contains: 'declined' } } });
      expect(note).not.toBeNull();
      expect((await startSession()).status).toBe(403);
    });

    it('only the client admin answers, once, and not after it expired', async () => {
      await ask();
      const req = await pending();
      expect((await sa.post(`/api/v1/support/requests/${req!.id}/accept`, {})).status).toBe(403);
      expect((await (await loginAs(ctx, companyId, 'ACCOUNTANT')).api.post(`/api/v1/support/requests/${req!.id}/accept`, {})).status).toBe(403);
      expect((await admin.post(`/api/v1/support/requests/${req!.id}/reject`, {})).status).toBe(201);
      expect((await admin.post(`/api/v1/support/requests/${req!.id}/accept`, {})).status).toBe(409);

      await ask();
      const old = await pending();
      await ctx.prisma.supportAccessRequest.update({ where: { id: old!.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await admin.post(`/api/v1/support/requests/${old!.id}/accept`, {})).status).toBe(409);
      // An expired request no longer blocks a new one.
      expect((await ask()).status).toBe(201);
    });

    it('another company\'s admin cannot answer it', async () => {
      await ask();
      const req = await pending();
      const otherId = (await createCompany(ctx.prisma, { name: 'Other Shop', businessType: 'RETAIL', modules: [] })).id;
      const otherAdmin = (await loginAs(ctx, otherId, 'ADMIN')).api;
      expect((await otherAdmin.post(`/api/v1/support/requests/${req!.id}/accept`, {})).status).toBe(404);
    });

    it('GeoInfosys sees what the client allows right now and the waiting request; the client cannot use this route', async () => {
      const live = () => sa.get('/api/v1/support/client-access');
      let res = await live();
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ access: 'OFF', until: null, request: null });
      await ask({ level: 'FULL', duration: '7d' });
      await setAccess('VIEW', '24h');
      res = await live();
      expect(res.body.access).toBe('VIEW');
      expect(new Date(res.body.until).getTime()).toBeGreaterThan(Date.now());
      expect(res.body.request).toMatchObject({ status: 'PENDING', level: 'FULL' });
      expect((await admin.get('/api/v1/support/client-access')).status).toBe(403);
      expect((await sa.get('/api/v1/support/client-access', { companyId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    });

    it('the client allowing access themselves answers a waiting request that access covers', async () => {
      await ask({ level: 'VIEW', duration: '24h' });
      const req = await pending();
      expect((await setAccess('FULL', '24h')).status).toBe(200);
      const after = await ctx.prisma.supportAccessRequest.findUnique({ where: { id: req!.id } });
      expect(after!.status).toBe('ACCEPTED');
      expect(after!.answeredAt).not.toBeNull();
      expect(after!.answeredByName).toBeTruthy();
      expect((await sa.get('/api/v1/support/requests/pending')).body.request).toBeNull();
      // Access stays as the client set it.
      expect((await admin.get('/api/v1/support/access')).body.access).toBe('FULL');
      expect((await startSession()).status).toBe(201);
    });

    it('a request the client\'s own access does not cover keeps waiting', async () => {
      await ask({ level: 'FULL', duration: '24h' });
      await setAccess('VIEW', 'untilOff');
      expect((await pending())!.status).toBe('PENDING');
      await setAccess('OFF');
      expect((await pending())!.status).toBe('PENDING');
      await ctx.prisma.supportAccessRequest.deleteMany({});
      await ask({ level: 'VIEW', duration: '7d' });
      await setAccess('FULL', '24h'); // enough access, but not for long enough
      expect((await pending())!.status).toBe('PENDING');
    });

    it('accept never lowers access the client already gave: the higher level and the later end stay', async () => {
      await ask({ level: 'VIEW', duration: '7d' });
      const req = await pending();
      await setAccess('FULL', '24h'); // covers the level, not the time: still waiting
      expect((await admin.post(`/api/v1/support/requests/${req!.id}/accept`, {})).status).toBe(201);
      let access = (await admin.get('/api/v1/support/access')).body;
      expect(access.access).toBe('FULL');
      expect((new Date(access.until).getTime() - Date.now()) / 86400e3).toBeGreaterThan(6.9);

      await ctx.prisma.supportAccessRequest.deleteMany({});
      await setAccess('VIEW', 'untilOff');
      await ask({ level: 'FULL', duration: '24h' });
      const r2 = await pending();
      expect((await admin.post(`/api/v1/support/requests/${r2!.id}/accept`, {})).status).toBe(201);
      access = (await admin.get('/api/v1/support/access')).body;
      expect(access.access).toBe('FULL');
      expect(access.until).toBeNull(); // "until I turn it off" is never shortened
    });

    it('requests show in the client\'s history', async () => {
      await ask();
      const h = await admin.get('/api/v1/support/history');
      expect(h.body.requests[0]).toMatchObject({ status: 'PENDING', level: 'FULL', reason: REASON });
    });
  });

  describe('emergency access', () => {
    it('works without permission only with the company name typed; 2 hours; the client is told it was an emergency', async () => {
      expect((await startSession({ emergency: true, confirmName: 'Wrong Name' })).status).toBe(400);
      sent.mail.length = 0;
      const s = await startSession({ emergency: true, confirmName: ' gopal store ' });
      expect(s.status).toBe(201);
      expect(s.body).toMatchObject({ kind: 'EMERGENCY', level: 'FULL' });
      expect((new Date(s.body.expiresAt).getTime() - Date.now()) / 3600e3).toBeLessThanOrEqual(2);
      expect((await sa.get('/api/v1/sales')).status).toBe(200);
      const note = await ctx.prisma.notification.findFirst({ where: { companyId, type: 'SUPPORT_ACCESS', title: { contains: 'Emergency' } } });
      expect(note).not.toBeNull();
      expect(sent.mail.some((m) => /emergency/i.test(String(m[1])))).toBe(true);
    });
  });

  describe('history the client can see', () => {
    it('lists each session with pages viewed and changes made, and each page opened', async () => {
      await setAccess('FULL', '24h');
      const s = await startSession();
      await sa.get('/api/v1/sales');
      await sa.get('/api/v1/clients');
      await sale(sa);
      const h = await admin.get('/api/v1/support/history');
      expect(h.status).toBe(200);
      const row = h.body.sessions.find((x: any) => x.id === s.body.id);
      expect(row).toMatchObject({ reason: REASON, kind: 'GRANTED', level: 'FULL' });
      expect(row.pagesViewed).toBeGreaterThanOrEqual(2);
      expect(row.changesMade).toBe(1);
      expect(h.body.changes[0]).toMatchObject({ access: 'FULL' });
      const act = await admin.get(`/api/v1/support/sessions/${s.body.id}/activity`);
      expect(act.status).toBe(200);
      expect(act.body.map((a: any) => a.action)).toEqual(expect.arrayContaining(['VIEW', 'CREATE']));
      expect(act.body.some((a: any) => a.path.includes('sales'))).toBe(true);
    });

    it('another company cannot see it; staff cannot see it', async () => {
      await setAccess('VIEW');
      const s = await startSession();
      const other = (await createCompany(ctx.prisma, { name: 'Other', businessType: 'RETAIL', modules: [] })).id;
      const otherAdmin = (await loginAs(ctx, other, 'ADMIN')).api;
      expect((await otherAdmin.get('/api/v1/support/history')).body.sessions).toEqual([]);
      expect((await otherAdmin.get(`/api/v1/support/sessions/${s.body.id}/activity`)).status).toBe(404);
      expect((await (await loginAs(ctx, companyId, 'STAFF')).api.get('/api/v1/support/history')).status).toBe(403);
    });
  });

  describe('new clients', () => {
    it('a client set up by GeoInfosys starts with 7 days of support access for setup, recorded in its history', async () => {
      const bare = await login(ctx.app, (await ctx.prisma.user.findUnique({ where: { id: saId } }))!.email);
      const res = await bare.post('/api/v1/users/provision-client', {
        companyName: 'Sita Pharmacy', businessType: 'PHARMACY', adminName: 'Sita', adminEmail: 'sita@pharmacy.test',
      });
      expect(res.status).toBe(201);
      const c = await ctx.prisma.company.findFirst({ where: { name: 'Sita Pharmacy' } });
      expect(c!.supportAccess).toBe('FULL');
      expect((c!.supportAccessUntil!.getTime() - Date.now()) / 86400e3).toBeCloseTo(7, 1);
      const change = await ctx.prisma.supportAccessChange.findFirst({ where: { companyId: c!.id } });
      expect(change?.note).toMatch(/setup/i);
    });
  });
});
