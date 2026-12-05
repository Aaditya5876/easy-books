import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Quotations: numbered by the server, "Valid Until" really expires them, and
// "To Sale" can set when to collect and TDS the customer keeps back.
describe('Quotation rules', () => {
  let ctx: TestContext;
  let admin: Api;
  const today = nepalToday();
  const day = (n: number) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const quote = (extra: object = {}) => admin.post('/api/v1/quotations', {
    clientName: 'Hotel Annapurna', dateAd: today, isVat: true, totalAmount: 0,
    items: [{ description: 'Rice', quantity: 5, unitPrice: 2600 }], ...extra,
  });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('numbering', () => {
    it('the server numbers quotations in order; a typed-in number is ignored', async () => {
      const a = (await quote({ quotationNumber: 'MY-OWN-1' })).body;
      const b = (await quote()).body;
      expect(a.quotationNumber).toMatch(/QT\/\d{4}-\d{2}\/0001$/);
      expect(b.quotationNumber).toMatch(/QT\/\d{4}-\d{2}\/0002$/);
    });

    it('saved at the same moment, quotations still get different numbers', async () => {
      const res = await Promise.all([1, 2, 3, 4, 5].map(() => quote()));
      expect(res.every((r) => r.status === 201)).toBe(true);
      expect(new Set(res.map((r) => r.body.quotationNumber)).size).toBe(5);
    });

    it('editing cannot change the number', async () => {
      const q = (await quote()).body;
      expect((await admin.put(`/api/v1/quotations/${q.id}`, { quotationNumber: 'HACKED' })).status).toBe(200);
      expect((await admin.get(`/api/v1/quotations/${q.id}`)).body.quotationNumber).toBe(q.quotationNumber);
    });
  });

  describe('Valid Until', () => {
    it('past its date, To Sale is refused unless confirmed', async () => {
      const q = (await quote({ dateAd: day(-20), validUntil: day(-1) })).body;
      const res = await admin.post(`/api/v1/quotations/${q.id}/convert`, {});
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/expired/i);
      expect((await admin.post(`/api/v1/quotations/${q.id}/convert`, { acceptExpired: true })).status).toBe(201);
    });

    it('renewing the date lets it convert; the last valid day still counts', async () => {
      const q = (await quote({ dateAd: day(-20), validUntil: day(-3) })).body;
      expect((await admin.put(`/api/v1/quotations/${q.id}`, { validUntil: day(10) })).status).toBe(200);
      expect((await admin.post(`/api/v1/quotations/${q.id}/convert`, {})).status).toBe(201);
      const lastDay = (await quote({ validUntil: today })).body;
      expect((await admin.post(`/api/v1/quotations/${lastDay.id}/convert`, {})).status).toBe(201);
    });
  });

  describe('To Sale: collect-by date and TDS', () => {
    it('the bill keeps the due date and the TDS the customer keeps back', async () => {
      const q = (await quote({ validUntil: day(30) })).body; // 13,000 + VAT 1,690 = 14,690
      const res = await admin.post(`/api/v1/quotations/${q.id}/convert`, { dueDate: day(15), tdsRate: 1.5 });
      expect([res.status, res.body.message]).toEqual([201, undefined]);
      const sale = await ctx.prisma.salesOrder.findUnique({ where: { id: res.body.id } });
      expect(sale!.dueDate!.toISOString().slice(0, 10)).toBe(day(15));
      expect([Number(sale!.totalAmount), Number(sale!.tdsRate), Number(sale!.tdsAmount)]).toEqual([14690, 1.5, 195]);
      const toCollect = (await admin.get('/api/v1/sales/to-collect')).body;
      expect(toCollect.totals.later.count + toCollect.totals.dueThisWeek.count).toBeGreaterThanOrEqual(1);
    });

    it('bad due date or TDS rate is refused and nothing is billed', async () => {
      const q = (await quote({ validUntil: day(30) })).body;
      expect((await admin.post(`/api/v1/quotations/${q.id}/convert`, { dueDate: day(-1) })).status).toBe(400);
      expect((await admin.post(`/api/v1/quotations/${q.id}/convert`, { tdsRate: 80 })).status).toBe(400);
      expect((await admin.get(`/api/v1/quotations/${q.id}`)).body.status).toBe('ACTIVE');
    });

    it('nothing extra: an udharo bill without due date or TDS, as before', async () => {
      const q = (await quote()).body;
      const res = await admin.post(`/api/v1/quotations/${q.id}/convert`);
      expect(res.status).toBe(201);
      const sale = await ctx.prisma.salesOrder.findUnique({ where: { id: res.body.id } });
      expect([sale!.dueDate, Number(sale!.tdsAmount), sale!.status]).toEqual([null, 0, 'PENDING']);
    });
  });
});
