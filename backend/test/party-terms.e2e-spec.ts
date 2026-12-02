import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Vendors / clients: Payment Terms (Immediate, NET-15…NET-60) and Credit Limit
// are saved (they used to be dropped), and an udharo bill with no due date
// gets one from the party's terms.
describe('Payment terms and credit limit', () => {
  let ctx: TestContext;
  let admin: Api;
  const today = nepalToday();
  const plus = (date: string, n: number) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const line = [{ description: 'Rice', quantity: 1, unitPrice: 1000 }];
  let himal: string;
  let ram: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('saved on vendors and clients', () => {
    it('a vendor keeps its terms and credit limit, and they can be changed', async () => {
      const res = await admin.post('/api/v1/vendors', { name: 'Himal Traders', paymentTerms: 'NET-30', creditLimit: 50000 });
      expect(res.status).toBe(201);
      himal = res.body.id;
      expect([res.body.paymentTerms, Number(res.body.creditLimit)]).toEqual(['NET-30', 50000]);
      const up = await admin.put(`/api/v1/vendors/${himal}`, { paymentTerms: 'NET-45', creditLimit: null });
      expect([up.body.paymentTerms, up.body.creditLimit]).toEqual(['NET-45', null]);
      expect((await admin.put(`/api/v1/vendors/${himal}`, { paymentTerms: 'NET-30' })).status).toBe(200);
    });

    it('a client too', async () => {
      const res = await admin.post('/api/v1/clients', { name: 'Ram Kirana', paymentTerms: 'NET-15', creditLimit: 30000 });
      expect(res.status).toBe(201);
      ram = res.body.id;
      const listed = (await admin.get('/api/v1/clients')).body.find((c: any) => c.id === ram);
      expect([listed.paymentTerms, Number(listed.creditLimit)]).toEqual(['NET-15', 30000]);
    });

    it('the forms send an empty email when none is typed: that means "no email", not an error', async () => {
      const v = await admin.post('/api/v1/vendors', { name: 'No Email Vendor', email: '', phone: '', contactPerson: '' });
      expect([v.status, v.body.message]).toEqual([201, undefined]);
      expect(v.body.email).toBeNull();
      const c = await admin.post('/api/v1/clients', { name: 'No Email Client', email: '  ' });
      expect([c.status, c.body.email]).toEqual([201, null]);
      const e = await admin.post('/api/v1/employees', { name: 'No Email Staff', email: '' });
      expect(e.status).toBe(201);
      // …and clearing it later works too; a badly written one is still refused.
      expect((await admin.put(`/api/v1/vendors/${v.body.id}`, { email: 'a@b.np' })).body.email).toBe('a@b.np');
      expect((await admin.put(`/api/v1/vendors/${v.body.id}`, { email: '' })).body.email).toBeNull();
      expect((await admin.post('/api/v1/vendors', { name: 'Bad Email', email: 'not-an-email' })).status).toBe(400);
    });

    it('unknown terms or a negative limit are refused', async () => {
      expect((await admin.post('/api/v1/vendors', { name: 'Bad', paymentTerms: 'NET-99' })).status).toBe(400);
      expect((await admin.post('/api/v1/clients', { name: 'Bad', creditLimit: -1 })).status).toBe(400);
    });
  });

  describe('due date from the terms', () => {
    it('udharo purchase with no due date: bill date + 30 days', async () => {
      const res = await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorId: himal, vendorName: 'Himal Traders', items: line });
      expect(res.status).toBe(201);
      expect(res.body.dueDate.slice(0, 10)).toBe(plus(today, 30));
    });

    it('a typed due date wins; paid in full has none', async () => {
      const typed = await admin.post('/api/v1/purchases', { dateAd: today, dueDate: plus(today, 5), isVat: false, vendorName: 'himal traders', items: line });
      expect(typed.body.dueDate.slice(0, 10)).toBe(plus(today, 5));
      const paid = await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorId: himal, vendorName: 'Himal Traders', items: line, payment: { type: 'FULL', paymentMethod: 'CASH' } });
      expect(paid.body.dueDate).toBeNull();
    });

    it('udharo sale to a NET-15 client: bill date + 15 days', async () => {
      const res = await admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientId: ram, clientName: 'Ram Kirana', items: line });
      expect(res.status).toBe(201);
      expect(res.body.dueDate.slice(0, 10)).toBe(plus(today, 15));
    });

    it('Immediate terms, or a new party: no due date is made up', async () => {
      await admin.post('/api/v1/vendors', { name: 'Cash Only Co', paymentTerms: 'Immediate' });
      const imm = await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Cash Only Co', items: line });
      expect(imm.body.dueDate).toBeNull();
      const fresh = await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Brand New Vendor', items: line });
      expect(fresh.body.dueDate).toBeNull();
    });
  });
});
