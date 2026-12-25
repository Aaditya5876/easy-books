import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { ledgerTotals } from './helpers/school';

// Inventory follows the bills: every purchase / sale / deleted bill shows in
// the item's Log, a sale that drops stock to the alert line notifies, and stock
// typed in when an item is added is Opening Stock in the books.
describe('Stock moves from bills', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let rice: string;
  const today = nepalToday();

  const stockOf = async (id: string) => Number((await admin.get(`/api/v1/inventory/${id}`)).body.quantity);
  const log = async (id: string) => (await admin.get(`/api/v1/inventory/${id}/adjustments`)).body as any[];
  const acc = async (name: string) => ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } });
  const lowAlerts = () => ctx.prisma.notification.count({ where: { type: 'LOW_STOCK', user: { role: 'ADMIN' } } });
  const riceLine = (quantity: number, unitPrice: number) => [{ inventoryItemId: rice, description: 'Rice', quantity, unitPrice }];

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('Log follows purchases and sales', () => {
    it('an item added with 0 qty has an empty log and nothing in the books', async () => {
      const res = await admin.post('/api/v1/inventory', { itemName: 'Rice', unit: 'KG', quantity: 0, unitPurchasePrice: 80, unitSellingPrice: 95, lowStockThreshold: 20 });
      expect(res.status).toBe(201);
      rice = res.body.id;
      expect(await log(rice)).toHaveLength(0);
      expect(await acc('Opening Stock')).toBeNull();
    });

    it('a purchase adds stock and logs "Purchase #… — vendor"', async () => {
      const p = await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Himal Traders', items: riceLine(100, 80) });
      expect(p.status).toBe(201);
      expect(await stockOf(rice)).toBe(100);
      const [last] = await log(rice);
      expect([last.adjustmentType, Number(last.quantityBefore), Number(last.quantityChange), Number(last.quantityAfter)]).toEqual(['ADDITION', 0, 100, 100]);
      expect(last.reason).toBe(`Purchase #${p.body.orderNumber} — Himal Traders`);
      expect(p.body.orderNumber).toMatch(/^PO\/\d{4}-\d{2}\/0001$/); // no abbreviation: not PO/PO/…
    });

    it('a sale takes stock out and logs "Sale #… — client"; crossing the alert line notifies once', async () => {
      const before = await lowAlerts();
      const s = await admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Ram Kirana', items: riceLine(85, 95) });
      expect(s.status).toBe(201);
      expect(await stockOf(rice)).toBe(15);
      const [last] = await log(rice);
      expect([last.adjustmentType, Number(last.quantityBefore), Number(last.quantityChange), Number(last.quantityAfter)]).toEqual(['SUBTRACTION', 100, -85, 15]);
      expect(last.reason).toBe(`Sale #${s.body.invoiceNumber} — Ram Kirana`);
      expect(await lowAlerts()).toBe(before + 1);
      const note = await ctx.prisma.notification.findFirst({ where: { type: 'LOW_STOCK' }, orderBy: { createdAt: 'desc' } });
      expect(note!.message).toBe('Rice has crossed its low-stock threshold (qty: 15)');

      // Already below the line: another sale does not alert again.
      await admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Walk-in', items: riceLine(5, 95), payment: { type: 'FULL', paymentMethod: 'CASH' } });
      expect(await stockOf(rice)).toBe(10);
      expect(await lowAlerts()).toBe(before + 1);
    });

    it('selling more than is left is refused and logs nothing', async () => {
      const n = (await log(rice)).length;
      const res = await admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Ram Kirana', items: riceLine(50, 95) });
      expect(res.status).toBe(400);
      expect(await stockOf(rice)).toBe(10);
      expect(await log(rice)).toHaveLength(n);
    });

    it('cancelling a sale puts the stock back, logged', async () => {
      const s = await admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Ram Kirana', items: riceLine(4, 95) });
      expect(await stockOf(rice)).toBe(6);
      expect((await admin.post(`/api/v1/sales/${s.body.id}/cancel`, { reason: 'Wrong customer' })).status).toBe(201);
      expect(await stockOf(rice)).toBe(10);
      expect((await log(rice))[0].reason).toBe(`Sale #${s.body.invoiceNumber} cancelled — stock put back`);
    });

    it('cancelling a purchase takes its stock out — refused when that stock is already sold', async () => {
      const small = await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Himal Traders', items: riceLine(20, 80) });
      expect(await stockOf(rice)).toBe(30);
      expect((await admin.post(`/api/v1/purchases/${small.body.id}/cancel`, { reason: 'Entered twice' })).status).toBe(201);
      expect(await stockOf(rice)).toBe(10);
      expect((await log(rice))[0].reason).toBe(`Purchase #${small.body.orderNumber} cancelled`);

      // The first purchase (100 kg) can't be undone: only 10 kg are left.
      const first = (await admin.get('/api/v1/purchases')).body.find((p: any) => Number(p.totalAmount) === 8000);
      const res = await admin.post(`/api/v1/purchases/${first.id}/cancel`, { reason: 'Entered twice' });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/Not enough stock/);
      expect(await stockOf(rice)).toBe(10);
    });

    it('a quotation turned into a sale logs it too', async () => {
      const q = await admin.post('/api/v1/quotations', { dateAd: today, isVat: false, totalAmount: 0, clientName: 'Ram Kirana', items: riceLine(3, 95) });
      expect([q.status, q.body.message]).toEqual([201, undefined]);
      const s = await admin.post(`/api/v1/quotations/${q.body.id}/convert`, {});
      expect([s.status, s.body.message]).toEqual([201, undefined]);
      expect(await stockOf(rice)).toBe(7);
      expect((await log(rice))[0].reason).toMatch(/^Sale #.* — Ram Kirana \(from Quotation #/);
    });
  });

  describe('opening stock in the books', () => {
    it('stock typed in when adding an item = Opening Stock (qty × purchase price), logged, books balanced', async () => {
      const res = await admin.post('/api/v1/inventory', { itemName: 'Sugar', unit: 'KG', quantity: 50, unitPurchasePrice: 100, unitSellingPrice: 120 });
      expect(res.status).toBe(201);
      const [first] = await log(res.body.id);
      expect([first.reason, Number(first.quantityAfter)]).toEqual(['Opening stock', 50]);
      expect(Number((await acc('Opening Stock'))!.currentBalance)).toBe(5000);
      expect((await acc('Opening Stock'))!.accountType).toBe('ASSET');
      const entries = await ctx.prisma.ledgerEntry.findMany({ where: { companyId, referenceType: 'OPENING_STOCK', referenceId: res.body.id } });
      expect(entries.map((e) => [Number(e.debit), Number(e.credit)]).sort()).toEqual([[0, 5000], [5000, 0]]);
      const t = await ledgerTotals(admin);
      expect(t.debit).toBeCloseTo(t.credit, 2);
    });

    it('deleting that item takes its opening stock back out', async () => {
      const salt = (await admin.post('/api/v1/inventory', { itemName: 'Salt', quantity: 10, unitPurchasePrice: 30 })).body.id;
      expect(Number((await acc('Opening Stock'))!.currentBalance)).toBe(5300);
      expect((await admin.del(`/api/v1/inventory/${salt}`)).status).toBe(200);
      expect(Number((await acc('Opening Stock'))!.currentBalance)).toBe(5000);
    });

    it('bulk import posts opening stock per item', async () => {
      const res = await admin.post('/api/v1/bulk/inventory', { rows: [
        { itemName: 'Dal', quantity: 20, unitPurchasePrice: 150 },
        { itemName: 'Oil', quantity: 0, unitPurchasePrice: 300 },
      ] });
      expect([200, 201]).toContain(res.status);
      expect(Number((await acc('Opening Stock'))!.currentBalance)).toBe(8000);
      const dal = (await admin.get('/api/v1/inventory')).body.find((i: any) => i.itemName === 'Dal');
      expect((await log(dal.id))[0].reason).toBe('Opening stock');
    });
  });
});
