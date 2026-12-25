import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday, PASSWORD } from './helpers/app';

// IRD invoice notice (7 Sep 2026) and Finance Ordinance 2083:
// - every print is counted: the first is the original, later ones numbered copies;
// - a stock item's HS code is kept on the bill line;
// - the company keeps its VAT filing frequency (monthly / four-monthly) and its
//   IRD e-billing approval number, which the printed bill shows.
describe('Invoice requirements, VAT filing and IRD approval', () => {
  let ctx: TestContext;
  let admin: Api;
  let other: Api;
  let companyId: string;
  const today = nepalToday();
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const fail = async (p: Promise<any>) => { const r = await p; return [r.status, r.body.message]; };

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Bill Co', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    const otherId = (await createCompany(ctx.prisma, { name: 'Other Co', businessType: 'RETAIL', modules: [] })).id;
    other = (await loginAs(ctx, otherId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('print count', () => {
    let sale: any;
    beforeAll(async () => {
      sale = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Walk-in', items: [{ description: 'Pen', quantity: 1, unitPrice: 100 }] }));
    });

    it('a new bill has not been printed; each print counts up (1 = original)', async () => {
      expect(sale.printCount).toBe(0);
      expect(await ok(admin.post(`/api/v1/sales/${sale.id}/printed`, {}))).toEqual({ printCount: 1 });
      expect(await ok(admin.post(`/api/v1/sales/${sale.id}/printed`, {}))).toEqual({ printCount: 2 });
    });

    it('prints at the same moment never share a number', async () => {
      const counts = (await Promise.all([1, 2, 3].map(() => ok(admin.post(`/api/v1/sales/${sale.id}/printed`, {}))))).map((r: any) => r.printCount);
      expect(counts.sort()).toEqual([3, 4, 5]);
    });

    it('a cancelled bill can still be printed (and counted); another company cannot touch it', async () => {
      const s = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Walk-in', items: [{ description: 'Pad', quantity: 1, unitPrice: 50 }] }));
      await ok(admin.post(`/api/v1/sales/${s.id}/cancel`, { reason: 'Wrong item' }));
      expect(await ok(admin.post(`/api/v1/sales/${s.id}/printed`, {}))).toEqual({ printCount: 1 });
      expect((await fail(other.post(`/api/v1/sales/${s.id}/printed`, {})))[0]).toBeGreaterThanOrEqual(400);
      expect((await ctx.prisma.salesOrder.findUniqueOrThrow({ where: { id: s.id } })).printCount).toBe(1);
    });

    it('the print count cannot be edited (the field is ignored)', async () => {
      await admin.put(`/api/v1/sales/${sale.id}`, { printCount: 0, notes: 'x' });
      expect((await ctx.prisma.salesOrder.findUniqueOrThrow({ where: { id: sale.id } })).printCount).toBe(5);
    });
  });

  describe('HS code', () => {
    it('kept on the stock item and copied to the bill line', async () => {
      const tea = await ok(admin.post('/api/v1/inventory', { itemName: 'Tea', unit: 'kg', quantity: 10, unitSellingPrice: 500, hsCode: '0902.30' }));
      expect(tea.hsCode).toBe('0902.30');
      const s = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Walk-in', items: [{ inventoryItemId: tea.id, description: 'Tea', quantity: 1, unitPrice: 500 }, { description: 'Delivery', quantity: 1, unitPrice: 100 }] }));
      expect(s.items.map((i: any) => i.hsCode)).toEqual(['0902.30', null]);
      // Changing the item later does not rewrite the issued bill.
      await ok(admin.put(`/api/v1/inventory/${tea.id}`, { hsCode: '0902.40', password: PASSWORD }));
      const print = await ok(admin.get(`/api/v1/sales/${s.id}/print`));
      expect(print.items.find((i: any) => i.description === 'Tea').hsCode).toBe('0902.30');
      // '' clears it; letters are refused.
      expect((await ok(admin.put(`/api/v1/inventory/${tea.id}`, { hsCode: '', password: PASSWORD }))).hsCode).toBeNull();
      expect((await fail(admin.put(`/api/v1/inventory/${tea.id}`, { hsCode: 'ABC', password: PASSWORD })))[0]).toBe(400);
    });
  });

  describe('company: VAT filing frequency and IRD approval', () => {
    const put = (data: Record<string, unknown>) => admin.put(`/api/v1/companies/${companyId}`, data);

    it('monthly or four-monthly; anything else is refused', async () => {
      expect((await ok(put({ vatSubmissionFreq: 'TRIMESTERLY' }))).vatSubmissionFreq).toBe('TRIMESTERLY');
      expect((await ok(put({ vatSubmissionFreq: 'MONTHLY' }))).vatSubmissionFreq).toBe('MONTHLY');
      expect(await fail(put({ vatSubmissionFreq: 'WEEKLY' }))).toEqual([400, 'VAT filing must be MONTHLY or TRIMESTERLY']);
    });

    it('the approval number and date are kept (trimmed; blank clears) and printed on bills', async () => {
      const c = await ok(put({ irdBillingApprovalNumber: '  IRD-EB-2083-118 ', irdBillingApprovalDate: '2026-11-15' }));
      expect(c.irdBillingApprovalNumber).toBe('IRD-EB-2083-118');
      expect(String(c.irdBillingApprovalDate).slice(0, 10)).toBe('2026-11-15');
      const s = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Walk-in', items: [{ description: 'Pen', quantity: 1, unitPrice: 100 }] }));
      expect((await ok(admin.get(`/api/v1/sales/${s.id}/print`))).company.irdBillingApprovalNumber).toBe('IRD-EB-2083-118');
      const cleared = await ok(put({ irdBillingApprovalNumber: '', irdBillingApprovalDate: '' }));
      expect([cleared.irdBillingApprovalNumber, cleared.irdBillingApprovalDate]).toEqual([null, null]);
    });

    it('refused: an over-long number, a bad or future date', async () => {
      expect((await fail(put({ irdBillingApprovalNumber: 'X'.repeat(61) })))[0]).toBe(400);
      expect((await fail(put({ irdBillingApprovalDate: 'yesterday' })))[0]).toBe(400);
      expect((await fail(put({ irdBillingApprovalDate: '2099-01-01' })))[0]).toBe(400);
    });
  });
});
