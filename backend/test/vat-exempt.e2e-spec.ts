import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { ledgerTotals } from './helpers/school';

// VAT-exempt goods and services (VAT Act Schedule 1 — e.g. rice, books,
// prescription glasses): a VAT bill charges 13% only on its taxable lines
// and labour. The split is kept on the bill for the VAT register, and
// returns take VAT off only for taxable goods.
describe('VAT-exempt items on bills', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  let rice: string; // exempt
  let cement: string; // taxable
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const balance = async (name: string) => Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);
  const balanced = async () => {
    const t = await ledgerTotals(admin);
    expect(t.debit).toBeCloseTo(t.credit, 2);
  };
  const register = () => ok(admin.get('/api/v1/reports/vat-register', { from: today, to: today }));

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Exempt Co', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    const r = await ok(admin.post('/api/v1/inventory', { itemName: 'Rice', unit: 'kg', quantity: 100, unitPurchasePrice: 80, unitSellingPrice: 100, vatExempt: true }));
    rice = r.id;
    expect(r.vatExempt).toBe(true);
    cement = (await ok(admin.post('/api/v1/inventory', { itemName: 'Cement', unit: 'bag', quantity: 100, unitPurchasePrice: 700, unitSellingPrice: 1000 }))).id;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('sales', () => {
    let sale: any;
    it('VAT only on the taxable line and labour; the exempt stock item carries none', async () => {
      const vatBefore = await balance('VAT Payable');
      sale = await ok(admin.post('/api/v1/sales', {
        dateAd: today, isVat: true, clientName: 'Mixed Buyer', laborCharges: 200,
        items: [
          { inventoryItemId: cement, description: 'Cement', quantity: 1, unitPrice: 1000 },
          { inventoryItemId: rice, description: 'Rice', quantity: 5, unitPrice: 100 },
        ],
      }));
      // Taxable 1000 + 200 labour = 1200 → VAT 156; exempt 500.
      expect([Number(sale.vatAmount), Number(sale.totalAmount), Number(sale.taxableAmount), Number(sale.exemptAmount)]).toEqual([156, 1856, 1200, 500]);
      expect(sale.items.map((i: any) => i.vatExempt)).toEqual([false, true]);
      expect(await balance('VAT Payable')).toBeCloseTo(vatBefore + 156, 2);
      await balanced();
    });

    it('the VAT register shows the bill split into taxable and exempt', async () => {
      const row = (await register()).sales.find((r: any) => r.number === sale.invoiceNumber);
      expect(row).toMatchObject({ total: 1856, taxable: 1200, exempt: 500, vat: 156 });
    });

    it('a line can override the stock item (taxable rice here; exempt typed line)', async () => {
      const s = await ok(admin.post('/api/v1/sales', {
        dateAd: today, isVat: true, clientName: 'Override Buyer',
        items: [
          { inventoryItemId: rice, description: 'Rice (packaged, taxed)', quantity: 1, unitPrice: 100, vatExempt: false },
          { description: 'Text books', quantity: 1, unitPrice: 300, vatExempt: true },
        ],
      }));
      expect([Number(s.vatAmount), Number(s.taxableAmount), Number(s.exemptAmount)]).toEqual([13, 100, 300]);
      expect((await admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Bad', items: [{ description: 'X', quantity: 1, unitPrice: 1, vatExempt: 'yes' }] })).status).toBe(400);
    });

    it('a non-VAT bill keeps no split', async () => {
      const s = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Plain Buyer', payment: { type: 'FULL', paymentMethod: 'CASH' }, items: [{ inventoryItemId: rice, description: 'Rice', quantity: 1, unitPrice: 100 }] }));
      expect([Number(s.vatAmount), s.taxableAmount, s.exemptAmount]).toEqual([0, null, null]);
    });

    it('returning exempt goods takes no VAT off; the note is exempt in the register', async () => {
      const riceLine = sale.items.find((i: any) => i.vatExempt);
      const note = await ok(admin.post('/api/v1/credit-notes', { salesOrderId: sale.id, dateAd: today, reason: 'Wet', lines: [{ orderItemId: riceLine.id, quantity: 2 }] }));
      expect([Number(note.amount), Number(note.vatAmount), Number(note.exemptAmount)]).toEqual([200, 0, 200]);
      const row = (await register()).sales.find((r: any) => r.number === note.creditNoteNumber);
      expect(row).toMatchObject({ total: -200, taxable: 0, exempt: -200, vat: 0 });
      await balanced();
    });

    it('returning taxable goods takes 13% off them', async () => {
      const cementLine = sale.items.find((i: any) => !i.vatExempt);
      const note = await ok(admin.post('/api/v1/credit-notes', { salesOrderId: sale.id, dateAd: today, reason: 'Broken', lines: [{ orderItemId: cementLine.id, quantity: 1 }] }));
      expect([Number(note.amount), Number(note.vatAmount), Number(note.exemptAmount)]).toEqual([1130, 130, 0]);
    });

    it('an amount-only return takes VAT on the bill\'s taxable share', async () => {
      // 1200 taxable of 1700 before VAT: 100 → VAT 100 × 1200/1700 × 13% = 9.18; exempt 29.41.
      const s = await ok(admin.post('/api/v1/sales', {
        dateAd: today, isVat: true, clientName: 'Share Buyer', laborCharges: 200,
        items: [
          { inventoryItemId: cement, description: 'Cement', quantity: 1, unitPrice: 1000 },
          { inventoryItemId: rice, description: 'Rice', quantity: 5, unitPrice: 100 },
        ],
      }));
      const note = await ok(admin.post('/api/v1/credit-notes', { salesOrderId: s.id, dateAd: today, reason: 'Discount', amount: 100 }));
      expect([Number(note.vatAmount), Number(note.exemptAmount)]).toEqual([9.18, 29.41]);
      await balanced();
    });
  });

  describe('purchases', () => {
    it('VAT receivable only on the taxable lines; split kept for the register', async () => {
      const vatBefore = await balance('VAT Receivable');
      const p = await ok(admin.post('/api/v1/purchases', {
        dateAd: today, isVat: true, vendorName: 'Mixed Supplier',
        items: [
          { inventoryItemId: cement, description: 'Cement', quantity: 2, unitPrice: 700 },
          { inventoryItemId: rice, description: 'Rice', quantity: 10, unitPrice: 80 },
        ],
      }));
      expect([Number(p.vatAmount), Number(p.taxableAmount), Number(p.exemptAmount), Number(p.totalAmount)]).toEqual([182, 1400, 800, 2382]);
      expect(await balance('VAT Receivable')).toBeCloseTo(vatBefore + 182, 2);
      const row = (await register()).purchases.find((r: any) => r.ourNumber === p.orderNumber && !r.isReturn);
      expect(row).toMatchObject({ taxable: 1400, exempt: 800, vat: 182 });
      await balanced();
    });
  });

  describe('quotations', () => {
    it('quoted with the same VAT, and the bill made from it keeps the split', async () => {
      const q = await ok(admin.post('/api/v1/quotations', {
        clientName: 'Quote Buyer', dateAd: today, totalAmount: 0, isVat: true,
        items: [
          { inventoryItemId: cement, description: 'Cement', quantity: 1, unitPrice: 1000 },
          { inventoryItemId: rice, description: 'Rice', quantity: 3, unitPrice: 100 },
        ],
      }));
      expect([Number(q.vatAmount), Number(q.totalAmount)]).toEqual([130, 1430]);
      expect(q.items.map((i: any) => i.vatExempt)).toEqual([false, true]);
      const sale = await ok(admin.post(`/api/v1/quotations/${q.id}/convert`, {}));
      const bill = await ok(admin.get(`/api/v1/sales/${sale.id}`));
      expect([Number(bill.vatAmount), Number(bill.taxableAmount), Number(bill.exemptAmount)]).toEqual([130, 1000, 300]);
      expect(bill.items.map((i: any) => i.vatExempt)).toEqual([false, true]);
    });
  });

  it('bulk import reads a "VAT exempt" column (yes / no)', async () => {
    await ok(admin.post('/api/v1/bulk/inventory', { rows: [{ itemName: 'Lentils', vatExempt: 'yes' }, { itemName: 'Paint', vatExempt: 'no' }] }));
    const items = (await admin.get('/api/v1/inventory')).body;
    expect(items.find((i: any) => i.itemName === 'Lentils').vatExempt).toBe(true);
    expect(items.find((i: any) => i.itemName === 'Paint').vatExempt).toBe(false);
  });
});
