import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { ledgerTotals } from './helpers/school';

// Fixed assets are bought through a purchase bill (vendor, VAT, udharo / paid),
// depreciated straight-line by the day with "Run depreciation" (latest run can
// be undone), and disposed with depreciation to that day plus gain / loss.
describe('Fixed assets', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let nabil: string;
  const today = nepalToday();
  const plus = (n: number, from = today) => { const d = new Date(`${from}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  const bal = async (name: string) => Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);
  const bank = async () => Number((await admin.get(`/api/v1/bank-accounts/${nabil}`)).body.currentBalance);
  const asset = async (id: string) => (await admin.get('/api/v1/fixed-assets')).body.find((a: any) => a.id === id);
  const balanced = async () => {
    const t = await ledgerTotals(admin);
    expect(t.debit).toBeCloseTo(t.credit, 2);
  };
  // 365 days ago, so one year of depreciation is due today.
  const yearAgo = plus(-365);
  const buy = (extra: object = {}) => admin.post('/api/v1/fixed-assets', {
    assetName: 'Computer', category: 'Computers', purchaseDateAd: yearAgo, cost: 100000, isVat: true,
    usefulLifeYears: 5, salvageValue: 0, vendorName: 'Tech World', payment: { type: 'CREDIT' }, ...extra,
  });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    nabil = (await admin.post('/api/v1/bank-accounts', { bankName: 'Nabil Bank', accountNumber: '001', openingBalance: 500000 })).body.id;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('buying', () => {
    let computer: string;

    it('on udharo with VAT: Fixed Assets 1,00,000, VAT Receivable 13,000, owed to the vendor 1,13,000', async () => {
      const res = await buy();
      expect([res.status, res.body.message]).toEqual([201, undefined]);
      computer = res.body.id;
      expect(res.body.purchaseOrder.orderNumber).toMatch(/^PO\//);
      expect(await bal('Fixed Assets')).toBe(100000);
      expect(await bal('VAT Receivable')).toBe(13000);
      expect(await bal('Purchase Expenses')).toBe(0);
      const toPay = (await admin.get('/api/v1/purchases/to-pay')).body.totals.all.amount;
      expect(toPay).toBe(113000);
      const vendor = (await admin.get('/api/v1/vendors')).body.find((v: any) => v.name === 'Tech World');
      expect(vendor.balance.due).toBe(113000);
      await balanced();
    });

    it('the bill is paid like any bill, from the chosen bank', async () => {
      const a = await asset(computer);
      expect((await admin.post(`/api/v1/purchases/${a.purchaseOrderId}/payment`, { amount: 113000, paymentMethod: 'BANK_TRANSFER', dateAd: today })).status).toBe(201);
      expect(await bank()).toBe(500000 - 113000);
    });

    it('paid now in cash; bad input is refused', async () => {
      expect((await buy({ assetName: 'Shelves', cost: 20000, isVat: false, payment: { type: 'FULL', paymentMethod: 'CASH' } })).status).toBe(201);
      expect(await bal('Cash in Hand')).toBe(-20000);
      expect((await buy({ salvageValue: 100000 })).status).toBe(400);
      expect((await buy({ purchaseDateAd: plus(5) })).status).toBe(400);
      expect((await buy({ vendorName: '' })).status).toBe(400);
      expect((await buy({ usefulLifeYears: 0 })).status).toBe(400);
    });

    it("its bill can't be cancelled, returned or a debit note made from Purchases", async () => {
      const a = await asset(computer);
      expect((await admin.post(`/api/v1/purchases/${a.purchaseOrderId}/cancel`, { reason: 'x' })).body.message).toBe('This bill is for a fixed asset — remove it from Fixed Assets');
      expect((await admin.post('/api/v1/debit-notes', { purchaseOrderId: a.purchaseOrderId, dateAd: today, reason: 'x', amount: 10 })).status).toBe(400);
    });
  });

  describe('depreciation', () => {
    it('preview, then run: one year of a 5-year computer = 20,000 (straight-line by the day)', async () => {
      const preview = (await admin.get('/api/v1/fixed-assets/depreciation/preview', { asOfDateAd: today })).body;
      const computerLine = preview.lines.find((l: any) => l.assetName === 'Computer');
      expect(computerLine.amount).toBe(20000);
      const res = await admin.post('/api/v1/fixed-assets/run-depreciation', { asOfDateAd: today });
      expect(res.status).toBe(201);
      expect(res.body.totalDepreciation).toBe(preview.total);
      expect(await bal('Depreciation Expense')).toBe(preview.total);
      const list = (await admin.get('/api/v1/fixed-assets')).body;
      const comp = list.find((a: any) => a.assetName === 'Computer');
      expect([Number(comp.accumulatedDepreciation), comp.bookValue, comp.dueNow]).toEqual([20000, 80000, 0]);
      await balanced();
    });

    it('running again for the same day books nothing; a future date is refused', async () => {
      expect((await admin.post('/api/v1/fixed-assets/run-depreciation', { asOfDateAd: today })).body.totalDepreciation).toBe(0);
      expect((await admin.post('/api/v1/fixed-assets/run-depreciation', { asOfDateAd: plus(10) })).status).toBe(400);
    });

    it('the latest run can be undone', async () => {
      const exp = await bal('Depreciation Expense');
      expect((await admin.post('/api/v1/fixed-assets/depreciation/undo-last', {})).status).toBe(201);
      expect(await bal('Depreciation Expense')).toBe(0);
      const comp = (await admin.get('/api/v1/fixed-assets')).body.find((a: any) => a.assetName === 'Computer');
      expect([Number(comp.accumulatedDepreciation), comp.lastDepreciationDateAd]).toEqual([0, null]);
      // And run again.
      await admin.post('/api/v1/fixed-assets/run-depreciation', { asOfDateAd: today });
      expect(await bal('Depreciation Expense')).toBe(exp);
    });

    it('editing: life and salvage change future depreciation; the cost never changes', async () => {
      const comp = (await admin.get('/api/v1/fixed-assets')).body.find((a: any) => a.assetName === 'Computer');
      expect((await admin.patch(`/api/v1/fixed-assets/${comp.id}`, { salvageValue: 90000 })).status).toBe(400);
      const res = await admin.patch(`/api/v1/fixed-assets/${comp.id}`, { assetName: 'Office computer', cost: 1, usefulLifeYears: 4 });
      expect([res.status, Number(res.body.cost), res.body.usefulLifeYears, res.body.assetName]).toEqual([200, 100000, 4, 'Office computer']);
    });
  });

  describe('disposal', () => {
    it('sold for 70,000 + VAT into the bank: depreciation to that day first, then a loss of book value − 70,000', async () => {
      const comp = (await admin.get('/api/v1/fixed-assets')).body.find((a: any) => a.assetName === 'Office computer');
      expect((await admin.post(`/api/v1/fixed-assets/${comp.id}/dispose`, { disposalDateAd: plus(-400), disposalAmount: 1 })).status).toBe(400);
      const before = await bank();
      const res = await admin.post(`/api/v1/fixed-assets/${comp.id}/dispose`, { disposalDateAd: today, disposalAmount: 70000, isVat: true, paymentMethod: 'BANK_TRANSFER' });
      expect([res.status, res.body.status, Number(res.body.disposalVat)]).toEqual([201, 'DISPOSED', 9100]);
      expect(await bank()).toBe(before + 79100);
      // Book value today = 1,00,000 − 20,000 = 80,000 → loss 10,000.
      expect(await bal('Gain/Loss on Disposal of Assets')).toBe(-10000);
      expect(await bal('VAT Payable')).toBe(9100);
      expect((await admin.post(`/api/v1/fixed-assets/${comp.id}/dispose`, { disposalDateAd: today, disposalAmount: 0 })).status).toBe(400);
      // The run before it can no longer be undone.
      expect((await admin.post('/api/v1/fixed-assets/depreciation/undo-last', {})).status).toBe(400);
      await balanced();
    });

    it('scrapped for nothing: the whole book value is a loss', async () => {
      const shelves = (await admin.get('/api/v1/fixed-assets')).body.find((a: any) => a.assetName === 'Shelves');
      const loss = await bal('Gain/Loss on Disposal of Assets');
      await admin.post(`/api/v1/fixed-assets/${shelves.id}/dispose`, { disposalDateAd: today, disposalAmount: 0 });
      const after = (await admin.get('/api/v1/fixed-assets')).body.find((a: any) => a.id === shelves.id);
      expect(await bal('Gain/Loss on Disposal of Assets')).toBe(loss - after.bookValue);
      expect(await bal('Fixed Assets')).toBe(0);
      await balanced();
    });
  });

  describe('deleting a wrong entry', () => {
    it('before any depreciation: the asset comes out; its bill and payment stay on record, cancelled and reversed today', async () => {
      const res = await buy({ assetName: 'Typo bike', purchaseDateAd: today, cost: 50000, isVat: false, payment: { type: 'FULL', paymentMethod: 'BANK_TRANSFER' } });
      const before = await bank();
      expect((await admin.del(`/api/v1/fixed-assets/${res.body.id}`)).status).toBe(200);
      expect(await bank()).toBe(before + 50000);
      // VAT Act s.29: the bill is cancelled, not deleted; its payment is voided, not deleted.
      expect((await admin.get('/api/v1/purchases')).body.find((p: any) => p.id === res.body.purchaseOrderId)?.status).toBe('CANCELLED');
      const pay = await ctx.prisma.payment.findFirst({ where: { purchaseOrderId: res.body.purchaseOrderId } });
      expect(pay?.voidedAt).not.toBeNull();
      await balanced();
    });
  });
});
