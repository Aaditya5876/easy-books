import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Templates = the print design; saved bills reprint; Spaces bill what was
// used; Workflow jobs keep their money trail; memos stay in their company.
describe('Print design, Spaces, Workflow and Memo rules', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL Hotel', businessType: 'FOOD_BEVERAGE', modules: [] })).id;
    await ctx.prisma.company.update({ where: { id: companyId }, data: { panVat: '600000001', address: 'Baglung' } });
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('print design (Templates)', () => {
    it('starts with the default; the admin saves a design; a bad one is refused', async () => {
      const d0 = await ok(admin.get(`/api/v1/companies/${companyId}/print-design`));
      expect(d0).toMatchObject({ accentColor: '#111827', showLogo: true, showSignature: true, invoiceTerms: '' });
      expect((await admin.put(`/api/v1/companies/${companyId}/print-design`, { accentColor: 'red' })).status).toBe(400);
      const saved = await ok(admin.put(`/api/v1/companies/${companyId}/print-design`, { accentColor: '#1f3a8a', invoiceTerms: '  No returns  ', bankDetails: 'Nabil A/c 001' }));
      expect(saved).toMatchObject({ accentColor: '#1f3a8a', invoiceTerms: 'No returns', bankDetails: 'Nabil A/c 001', showSignature: true });
    });

    it('staff read it (they print) but can\'t change it', async () => {
      const staff = (await loginAs(ctx, companyId, 'STAFF', ['SALES'])).api;
      expect((await staff.get(`/api/v1/companies/${companyId}/print-design`)).body.accentColor).toBe('#1f3a8a');
      expect((await staff.put(`/api/v1/companies/${companyId}/print-design`, { accentColor: '#000000' })).status).toBe(403);
    });

    it('a saved bill reprints with the letterhead and the design; a quotation too', async () => {
      const sale = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Ram', clientPanVat: '601234567', items: [{ description: 'Tea', quantity: 2, unitPrice: 100 }], payment: { type: 'FULL', paymentMethod: 'CASH' } }));
      const p = await ok(admin.get(`/api/v1/sales/${sale.id}/print`));
      expect([p.invoiceNumber, Number(p.totalAmount), p.items.length]).toEqual([sale.invoiceNumber, 226, 1]);
      expect(p.company).toMatchObject({ name: 'JBL Hotel', panVat: '600000001', address: 'Baglung' });
      expect(p.design.invoiceTerms).toBe('No returns');
      expect(p.company.printDesign).toBeUndefined();
      const q = await ok(admin.post('/api/v1/quotations', { clientName: 'Ram', dateAd: today, totalAmount: 1, items: [{ description: 'x', quantity: 1, unitPrice: 10 }] }));
      expect((await ok(admin.get(`/api/v1/quotations/${q.id}/print`))).design.accentColor).toBe('#1f3a8a');
    });
  });

  describe('Spaces', () => {
    let room: any;
    beforeAll(async () => { room = await ok(admin.post('/api/v1/spaces', { name: '101', type: 'ROOM', rate: 2000, rateUnit: 'NIGHT' })); });
    const free = () => admin.patch(`/api/v1/spaces/${room.id}/status`, { status: 'FREE' });

    it('P1: a stay with charges can\'t be cancelled (close it to bill); a reservation can', async () => {
      const s = await ok(admin.post(`/api/v1/spaces/${room.id}/sessions`, { mode: 'OCCUPY', guestName: 'Ram' }));
      await ok(admin.post(`/api/v1/space-sessions/${s.id}/charges`, { description: 'Dinner', quantity: 2, unitPrice: 500 }));
      const r = await admin.post(`/api/v1/space-sessions/${s.id}/cancel`, {});
      expect([r.status, r.body.message]).toEqual([400, expect.stringMatching(/close the stay to bill them/)]);
      await ctx.prisma.spaceSession.update({ where: { id: s.id }, data: { startedAt: new Date(Date.now() - 3 * 3600_000) } });
      const closed = await ok(admin.post(`/api/v1/space-sessions/${s.id}/close`, { paymentMethod: 'CASH' }));
      expect(closed.totalAmount).toBe(1000 + 2000);
      await free();
      const res = await ok(admin.post(`/api/v1/spaces/${room.id}/sessions`, { mode: 'RESERVE', guestName: 'Hari' }));
      expect((await admin.post(`/api/v1/space-sessions/${res.id}/cancel`, {})).status).toBe(201);
    });

    it('P1: a stay opened by mistake (no charges, under an hour) can be cancelled; an older one can\'t', async () => {
      const s = await ok(admin.post(`/api/v1/spaces/${room.id}/sessions`, { mode: 'OCCUPY', guestName: 'Mistake' }));
      expect((await admin.post(`/api/v1/space-sessions/${s.id}/cancel`, {})).status).toBe(201);
      const s2 = await ok(admin.post(`/api/v1/spaces/${room.id}/sessions`, { mode: 'OCCUPY', guestName: 'Gita' }));
      await ctx.prisma.spaceSession.update({ where: { id: s2.id }, data: { startedAt: new Date(Date.now() - 2 * 3600_000) } });
      expect((await admin.post(`/api/v1/space-sessions/${s2.id}/cancel`, {})).body.message).toMatch(/over an hour ago/);
      await ok(admin.post(`/api/v1/space-sessions/${s2.id}/close`, { paymentMethod: 'CASH' }));
      await free();
    });

    it('P2/P3: nights by date (25 hours over one date change = 1 night); the bill has today\'s Nepal date', async () => {
      const s = await ok(admin.post(`/api/v1/spaces/${room.id}/sessions`, { mode: 'OCCUPY', guestName: 'Sita' }));
      const yesterday = new Date(`${today}T00:00:00Z`); yesterday.setUTCDate(yesterday.getUTCDate() - 1);
      // Yesterday 23:00 Nepal (17:15 UTC) → today: one date change.
      await ctx.prisma.spaceSession.update({ where: { id: s.id }, data: { startedAt: new Date(yesterday.getTime() + 17.25 * 3600_000) } });
      const g = await ok(admin.get(`/api/v1/space-sessions/${s.id}`));
      expect([g.timeCharge.quantity, g.timeCharge.amount]).toEqual([1, 2000]);
      const closed = await ok(admin.post(`/api/v1/space-sessions/${s.id}/close`, { paymentMethod: 'CASH' }));
      const bill = await ctx.prisma.salesOrder.findUnique({ where: { id: closed.salesOrderId } });
      expect(bill!.dateAd.toISOString()).toBe(`${today}T00:00:00.000Z`);
      await free();
    });
  });

  describe('Workflow and Memo', () => {
    let job: any;
    beforeAll(async () => { job = await ok(admin.post('/api/v1/tasks', { title: 'Wedding', priority: 'MEDIUM', status: 'PENDING' })); });

    it('W1: staff change a job\'s status and notes only', async () => {
      const staff = (await loginAs(ctx, companyId, 'STAFF')).api;
      expect((await staff.put(`/api/v1/tasks/${job.id}`, { status: 'IN_PROGRESS', notes: 'Hall booked' })).status).toBe(200);
      const r = await staff.put(`/api/v1/tasks/${job.id}`, { title: 'Changed', status: 'COMPLETED' });
      expect([r.status, r.body.message]).toEqual([403, expect.stringMatching(/status and notes only/)]);
      expect((await ctx.prisma.task.findUnique({ where: { id: job.id } }))!.title).toBe('Wedding');
    });

    it('W2: a job with bills can\'t be deleted; an empty one can', async () => {
      await ok(admin.post('/api/v1/sales', { dateAd: today, clientName: 'Hari', taskId: job.id, items: [{ description: 'Hall', quantity: 1, unitPrice: 5000 }] }));
      const r = await admin.del(`/api/v1/tasks/${job.id}`);
      expect([r.status, r.body.message]).toEqual([400, expect.stringMatching(/1 sales bill\(s\) — mark it Completed or Cancelled/)]);
      const empty = await ok(admin.post('/api/v1/tasks', { title: 'Typo', priority: 'LOW', status: 'PENDING' }));
      expect((await admin.del(`/api/v1/tasks/${empty.id}`)).status).toBe(200);
    });

    it('M1/M2: a memo links only to this company\'s job; a deleted memo can\'t be edited', async () => {
      const other = (await createCompany(ctx.prisma, { name: 'Other', businessType: 'RETAIL', modules: [] })).id;
      const theirs = await ok((await loginAs(ctx, other, 'ADMIN')).api.post('/api/v1/tasks', { title: 'Theirs', priority: 'LOW', status: 'PENDING' }));
      expect((await admin.post('/api/v1/memos', { category: 'LETTER', title: 'x', referenceId: theirs.id, dateAd: today })).status).toBe(400);
      const memo = await ok(admin.post('/api/v1/memos', { category: 'LETTER', title: 'Note', referenceId: job.id, dateAd: today }));
      await ok(admin.del(`/api/v1/memos/${memo.id}`));
      expect((await admin.put(`/api/v1/memos/${memo.id}`, { title: 'Back' })).status).toBe(404);
    });
  });
});
