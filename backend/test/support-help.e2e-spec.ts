import { createTestApp, resetDb, createCompany, loginAs, login, Api, TestContext, nepalToday, sent } from './helpers/app';

// The client's admin asks GeoInfosys for help. The request is the client's
// permission: when GeoInfosys accepts it, view-and-fix access opens for the
// time the admin chose (counted from the accept). Marking it solved turns
// access off again.
describe('Help requests: the client asks GeoInfosys for help', () => {
  let ctx: TestContext;
  let companyId: string;
  let otherId: string;
  let admin: Api;
  let adminName: string;
  let sa: Api; // SUPER_ADMIN scoped to the client company
  let saBare: Api; // SUPER_ADMIN with no company
  let saEmail: string;
  const today = nepalToday();
  const PROBLEM = 'Trial balance is not matching after the last purchase';
  const shot = (cid: string) => `/uploads/${cid}_0f0f0f0f-0000-4000-8000-0000000000aa.png`;

  const ask = (body: object = {}, as: Api = admin) => as.post('/api/v1/support/help', { problem: PROBLEM, duration: '24h', ...body });
  const sale = (api: Api) => api.post('/api/v1/sales', {
    dateAd: today, isVat: false, clientName: 'Hari', items: [{ description: 'Rice', quantity: 1, unitPrice: 100 }],
  });
  const access = async () => ctx.prisma.company.findUnique({ where: { id: companyId }, select: { supportAccess: true, supportAccessUntil: true } });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Hotel Everest', businessType: 'RETAIL', modules: [] })).id;
    otherId = (await createCompany(ctx.prisma, { name: 'Other Shop', businessType: 'RETAIL', modules: [] })).id;
    const a = await loginAs(ctx, companyId, 'ADMIN');
    admin = a.api;
    adminName = a.user.name;
    const s = await loginAs(ctx, companyId, 'SUPER_ADMIN');
    sa = s.api;
    saEmail = s.user.email;
    saBare = await login(ctx.app, s.user.email);
  });
  afterAll(async () => { await ctx.app.close(); });

  beforeEach(async () => {
    await ctx.prisma.supportHelpRequest.deleteMany({});
    await ctx.prisma.supportSession.deleteMany({});
    await ctx.prisma.company.update({ where: { id: companyId }, data: { supportAccess: 'OFF', supportAccessUntil: null } });
  });

  describe('the admin asks', () => {
    it('GeoInfosys gets a notification and an email; nothing opens until GeoInfosys accepts', async () => {
      sent.mail.length = 0;
      const res = await ask({ files: [shot(companyId)] });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'OPEN', problem: PROBLEM, duration: '24h', files: [shot(companyId)] });
      const note = await ctx.prisma.notification.findFirst({ where: { type: 'SUPPORT_ACCESS', title: { contains: 'needs help' } } });
      expect(note!.message).toContain(PROBLEM);
      expect(note!.message).toContain('Hotel Everest');
      expect(sent.mail.some((m) => String(m[0]) === saEmail && String(m[2]).includes(PROBLEM))).toBe(true);
      expect((await access())!.supportAccess).toBe('OFF');
      expect((await sale(sa)).status).toBe(403);
    });

    it('checks the problem, the time and the files; only the client admin can ask; one at a time', async () => {
      expect((await ask({ problem: 'broken' })).status).toBe(400);
      expect((await ask({ duration: 'untilOff' })).status).toBe(400);
      expect((await ask({ files: [shot(otherId)] })).status).toBe(400);
      expect((await ask({}, (await loginAs(ctx, companyId, 'ACCOUNTANT')).api)).status).toBe(403);
      expect((await ask({}, sa)).status).toBe(403);
      expect((await ask()).status).toBe(201);
      expect((await ask()).status).toBe(409);
    });

    it('the admin sees their requests; another company does not', async () => {
      await ask();
      const mine = await admin.get('/api/v1/support/help');
      expect(mine.status).toBe(200);
      expect(mine.body[0]).toMatchObject({ status: 'OPEN', problem: PROBLEM, requestedByName: adminName });
      const other = (await loginAs(ctx, otherId, 'ADMIN')).api;
      expect((await other.get('/api/v1/support/help')).body).toHaveLength(0);
    });
  });

  describe('GeoInfosys answers', () => {
    it('sees open requests from every client, with the client name', async () => {
      await ask();
      const res = await saBare.get('/api/v1/support/help/open');
      expect(res.status).toBe(200);
      expect(res.body[0]).toMatchObject({ companyId, companyName: 'Hotel Everest', status: 'OPEN', problem: PROBLEM });
      expect((await admin.get('/api/v1/support/help/open')).status).toBe(403);
    });

    it('can open the screenshot of an open request before accepting, but no other client file', async () => {
      await ask({ files: [shot(companyId)] });
      // Not refused (the test file does not exist, so 404 rather than 403).
      expect((await saBare.get(shot(companyId))).status).toBe(404);
      const other = `/uploads/${companyId}_0f0f0f0f-0000-4000-8000-0000000000bb.png`;
      expect((await saBare.get(other)).status).toBe(403);
    });

    it('accept: view and fix opens at once for the chosen time, no second request; the client is told', async () => {
      const req = (await ask({ duration: '7d' })).body;
      sent.mail.length = 0;
      const res = await saBare.post(`/api/v1/support/help/${req.id}/accept`, {});
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'IN_PROGRESS', companyId });
      const a = await access();
      expect(a!.supportAccess).toBe('FULL');
      const days = (a!.supportAccessUntil!.getTime() - Date.now()) / 86400e3;
      expect(days).toBeGreaterThan(6.9);
      expect(days).toBeLessThanOrEqual(7);
      const change = await ctx.prisma.supportAccessChange.findFirst({ where: { companyId }, orderBy: { createdAt: 'desc' } });
      expect(change).toMatchObject({ access: 'FULL' });
      expect(change!.note).toContain('Help request');
      const note = await ctx.prisma.notification.findFirst({ where: { companyId, type: 'SUPPORT_ACCESS', title: { contains: 'is helping' } } });
      expect(note).not.toBeNull();
      // Straight in: a support session and a fix.
      expect((await sa.post('/api/v1/support/sessions', { reason: `Help request: ${PROBLEM}` })).status).toBe(201);
      expect((await sale(sa)).status).toBe(201);
    });

    it('accept never shortens access the client already gave', async () => {
      await ctx.prisma.company.update({ where: { id: companyId }, data: { supportAccess: 'FULL', supportAccessUntil: null } });
      const req = (await ask()).body;
      await saBare.post(`/api/v1/support/help/${req.id}/accept`, {});
      expect(await access()).toMatchObject({ supportAccess: 'FULL', supportAccessUntil: null });
    });

    it('solved: access turns off, open sessions end, and the client is told with the note', async () => {
      const req = (await ask()).body;
      await saBare.post(`/api/v1/support/help/${req.id}/accept`, {});
      await sa.post('/api/v1/support/sessions', { reason: `Help request: ${PROBLEM}` });
      sent.mail.length = 0;
      const res = await saBare.post(`/api/v1/support/help/${req.id}/solve`, { note: 'Fixed the wrong purchase entry' });
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('SOLVED');
      expect((await access())!.supportAccess).toBe('OFF');
      expect(await ctx.prisma.supportSession.count({ where: { companyId, endedAt: null } })).toBe(0);
      expect((await sale(sa)).status).toBe(403);
      const note = await ctx.prisma.notification.findFirst({ where: { companyId, type: 'SUPPORT_ACCESS', title: { contains: 'solved' } } });
      expect(note!.message).toContain('Fixed the wrong purchase entry');
      expect(sent.mail.some((m) => String(m[2]).includes('Fixed the wrong purchase entry'))).toBe(true);
    });

    it('only GeoInfosys accepts or solves; in the right order; once', async () => {
      const req = (await ask()).body;
      expect((await admin.post(`/api/v1/support/help/${req.id}/accept`, {})).status).toBe(403);
      expect((await saBare.post(`/api/v1/support/help/${req.id}/solve`, {})).status).toBe(409);
      expect((await saBare.post(`/api/v1/support/help/${req.id}/accept`, {})).status).toBe(201);
      expect((await saBare.post(`/api/v1/support/help/${req.id}/accept`, {})).status).toBe(409);
      expect((await saBare.post('/api/v1/support/help/00000000-0000-4000-8000-000000000000/accept', {})).status).toBe(404);
    });
  });

  describe('the admin cancels', () => {
    it('before GeoInfosys accepts: nothing was opened', async () => {
      const req = (await ask()).body;
      const res = await admin.post(`/api/v1/support/help/${req.id}/cancel`, {});
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('CANCELLED');
      expect((await saBare.post(`/api/v1/support/help/${req.id}/accept`, {})).status).toBe(409);
      // A new one can be sent.
      expect((await ask()).status).toBe(201);
    });

    it('while GeoInfosys is helping: access turns off at once', async () => {
      const req = (await ask()).body;
      await saBare.post(`/api/v1/support/help/${req.id}/accept`, {});
      expect((await admin.post(`/api/v1/support/help/${req.id}/cancel`, {})).status).toBe(201);
      expect((await access())!.supportAccess).toBe('OFF');
    });

    it('another company cannot cancel it', async () => {
      const req = (await ask()).body;
      const other = (await loginAs(ctx, otherId, 'ADMIN')).api;
      expect((await other.post(`/api/v1/support/help/${req.id}/cancel`, {})).status).toBe(404);
    });
  });

  it('help requests show in the client\'s history', async () => {
    await ask();
    const h = await admin.get('/api/v1/support/history');
    expect(h.body.help[0]).toMatchObject({ status: 'OPEN', problem: PROBLEM });
  });
});
