import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Bill details the forms ask for were silently dropped before: the due date
// (purchase and sale), the vendor's own bill number and who ordered it.
describe('Bill details: due date, vendor bill no., ordered by', () => {
  let ctx: TestContext;
  let admin: Api;
  const today = nepalToday();
  const plusDays = (n: number) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const line = [{ description: 'Rice 25kg', quantity: 2, unitPrice: 2000 }];
  const purchase = (body: object) => admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Himal Traders', items: line, ...body });
  const sale = (body: object) => admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Ram Kirana', items: line, ...body });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    // Stock for the sale lines is not needed: they are not linked to inventory.
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('purchase', () => {
    it('udharo: due date, vendor bill no. and ordered by are saved and come back', async () => {
      const res = await purchase({ dueDate: plusDays(30), vendorBillNumber: ' HT-4521 ', orderedBy: ' Sita ' });
      expect([res.status, res.body.message]).toEqual([201, undefined]);
      expect(res.body.dueDate.slice(0, 10)).toBe(plusDays(30));
      expect(res.body.vendorBillNumber).toBe('HT-4521');
      expect(res.body.orderedBy).toBe('Sita');
      const again = (await admin.get(`/api/v1/purchases/${res.body.id}`)).body;
      expect([again.dueDate.slice(0, 10), again.vendorBillNumber, again.orderedBy]).toEqual([plusDays(30), 'HT-4521', 'Sita']);
    });

    it('part paid keeps the due date (for the rest)', async () => {
      const res = await purchase({ dueDate: plusDays(10), payment: { type: 'PARTIAL', amount: 1000, paymentMethod: 'CASH' } });
      expect(res.status).toBe(201);
      expect(res.body.dueDate.slice(0, 10)).toBe(plusDays(10));
    });

    it('paid in full has nothing owed, so no due date is kept', async () => {
      const res = await purchase({ dueDate: plusDays(10), payment: { type: 'FULL', paymentMethod: 'CASH' } });
      expect(res.status).toBe(201);
      expect(res.body.dueDate).toBeNull();
    });

    it('a due date before the bill date, or not a date, is refused', async () => {
      const before = await purchase({ dueDate: plusDays(-1) });
      expect(before.status).toBe(400);
      expect(before.body.message).toMatch(/Due date can't be before the bill date/);
      expect((await purchase({ dueDate: 'soon' })).status).toBe(400);
    });

    it('all three are optional', async () => {
      const res = await purchase({});
      expect(res.status).toBe(201);
      expect([res.body.dueDate, res.body.vendorBillNumber, res.body.orderedBy]).toEqual([null, null, null]);
    });

    it('due date and ordered by can be corrected later; the vendor bill no. can be filled in while empty', async () => {
      const id = (await purchase({})).body.id;
      const res = await admin.put(`/api/v1/purchases/${id}`, { dueDate: plusDays(5), vendorBillNumber: 'HT-9', orderedBy: 'Ram' });
      expect(res.status).toBe(200);
      expect([res.body.dueDate.slice(0, 10), res.body.vendorBillNumber, res.body.orderedBy]).toEqual([plusDays(5), 'HT-9', 'Ram']);
      expect((await admin.put(`/api/v1/purchases/${id}`, { dueDate: plusDays(-3) })).status).toBe(400);
      const cleared = await admin.put(`/api/v1/purchases/${id}`, { dueDate: null });
      expect(cleared.body.dueDate).toBeNull();
      // The vendor's bill number is filled in once; after that it is locked (VAT Act s.29).
      expect((await admin.put(`/api/v1/purchases/${id}`, { vendorBillNumber: 'HT-10' })).status).toBe(400);
      expect((await admin.put(`/api/v1/purchases/${id}`, { vendorBillNumber: 'HT-9' })).status).toBe(200);
    });
  });

  describe('sale', () => {
    it('udharo: the due date is saved', async () => {
      const res = await sale({ dueDate: plusDays(15) });
      expect([res.status, res.body.message]).toEqual([201, undefined]);
      expect(res.body.dueDate.slice(0, 10)).toBe(plusDays(15));
    });

    it('received in full: no due date', async () => {
      const res = await sale({ dueDate: plusDays(15), payment: { type: 'FULL', paymentMethod: 'CASH' } });
      expect(res.status).toBe(201);
      expect(res.body.dueDate).toBeNull();
    });

    it('a due date before the bill date is refused', async () => {
      const res = await sale({ dueDate: plusDays(-2) });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/Due date can't be before the bill date/);
    });

    it('can be changed later', async () => {
      const id = (await sale({})).body.id;
      const res = await admin.put(`/api/v1/sales/${id}`, { dueDate: plusDays(7) });
      expect(res.status).toBe(200);
      expect(res.body.dueDate.slice(0, 10)).toBe(plusDays(7));
    });

    it('a line that is not a stock item (empty stock link from the form) saves, on a sale and a purchase', async () => {
      const blank = [{ inventoryItemId: '', description: 'Service', quantity: 1, unitPrice: 500 }];
      const s = await sale({ items: blank });
      expect([s.status, s.body.message]).toEqual([201, undefined]);
      expect(s.body.items[0].inventoryItemId).toBeNull();
      const p = await purchase({ items: blank });
      expect([p.status, p.body.message]).toEqual([201, undefined]);
      expect(p.body.items[0].inventoryItemId).toBeNull();
    });

    it('the saved invoice number is the one to print (the server numbers invoices)', async () => {
      const res = await sale({ invoiceNumber: 'INV-83/84-001' });
      expect(res.status).toBe(201);
      expect(res.body.invoiceNumber).not.toBe('INV-83/84-001');
      expect(res.body.invoiceNumber).toMatch(/\/\d{4}-\d{2}\/\d{4}$/);
    });
  });
});
