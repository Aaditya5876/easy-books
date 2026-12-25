import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { ledgerTotals } from './helpers/school';

// Credit notes (customer returns / overcharge on a sale) and debit notes
// (JBL returns goods to a vendor): VAT comes back out, the bill's due goes
// down, stock moves, refunds, limits, cancel — and the books stay balanced.
describe('Credit and debit notes', () => {
  let ctx: TestContext;
  let admin: Api;
  let other: Api;
  let companyId: string;
  let rice: string;
  const today = nepalToday();

  const bal = async (name: string) => Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);
  const stock = async () => Number((await admin.get(`/api/v1/inventory/${rice}`)).body.quantity);
  const sale = async (id: string) => (await admin.get(`/api/v1/sales/${id}`)).body;
  const purchase = async (id: string) => (await admin.get(`/api/v1/purchases/${id}`)).body;
  const riceLine = (quantity: number, unitPrice: number) => [{ inventoryItemId: rice, description: 'Rice', quantity, unitPrice }];
  const balanced = async () => {
    const t = await ledgerTotals(admin);
    expect(t.debit).toBeCloseTo(t.credit, 2);
  };
  const credit = (body: object) => admin.post('/api/v1/credit-notes', { dateAd: today, reason: 'Returned', ...body });
  const debit = (body: object) => admin.post('/api/v1/debit-notes', { dateAd: today, reason: 'Damaged', ...body });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    const otherId = (await createCompany(ctx.prisma, { name: 'Other Shop', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    other = (await loginAs(ctx, otherId, 'ADMIN')).api;
    rice = (await admin.post('/api/v1/inventory', { itemName: 'Rice', quantity: 0, unitPurchasePrice: 80, lowStockThreshold: 0 })).body.id;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('credit note on an udharo VAT sale', () => {
    let saleId: string;
    let itemId: string;
    let noteId: string;

    beforeAll(async () => {
      await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Himal Traders', items: riceLine(100, 80), payment: { type: 'FULL', paymentMethod: 'CASH' } });
      const s = await admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Ram Kirana', items: riceLine(10, 100) });
      saleId = s.body.id;
      itemId = s.body.items[0].id;
      expect([Number(s.body.totalAmount), Number(s.body.vatAmount)]).toEqual([1130, 130]);
    });

    it('5 kg back: VAT Payable and Accounts Receivable go down, Sales Returns up, stock back, bill due down', async () => {
      const res = await credit({ salesOrderId: saleId, lines: [{ orderItemId: itemId, quantity: 5 }], reason: '5 kg bad' });
      expect([res.status, res.body.message]).toEqual([201, undefined]);
      noteId = res.body.id;
      expect(res.body.creditNoteNumber).toMatch(/^CN\/\d{4}-\d{2}\/0001$/);
      expect([Number(res.body.amount), Number(res.body.vatAmount)]).toEqual([565, 65]);
      expect(await bal('VAT Payable')).toBe(65);
      expect(await bal('Sales Returns')).toBe(500);
      expect(await bal('Accounts Receivable')).toBe(565);
      expect(await stock()).toBe(95);
      const s = await sale(saleId);
      expect([Number(s.returnedAmount), Number(s.returnedVat), s.status]).toEqual([565, 65, 'PENDING']);
      expect((await admin.get('/api/v1/sales/to-collect')).body.totals.all.amount).toBe(565);
      const log = (await admin.get(`/api/v1/inventory/${rice}/adjustments`)).body[0];
      expect(log.reason).toBe(`Credit note ${res.body.creditNoteNumber} — Ram Kirana`);
      await balanced();
    });

    it('cannot return more than was sold (counting earlier returns), or more money than is left', async () => {
      const qty = await credit({ salesOrderId: saleId, lines: [{ orderItemId: itemId, quantity: 6 }] });
      expect([qty.status, qty.body.message]).toEqual([400, 'Only 5 of "Rice" can still be returned']);
      const money = await credit({ salesOrderId: saleId, amount: 999999 });
      expect([money.status, money.body.message]).toEqual([400, 'More than what is left on the bill (NPR 565)']);
    });

    it('needs a bill of this company, and either lines or an amount', async () => {
      expect((await other.post('/api/v1/credit-notes', { salesOrderId: saleId, dateAd: today, reason: 'x', amount: 10 })).status).toBe(404);
      expect((await credit({ amount: 10 })).status).toBe(400);
      expect((await credit({ salesOrderId: saleId })).status).toBe(400);
      expect((await credit({ salesOrderId: saleId, amount: 10, lines: [{ orderItemId: itemId, quantity: 1 }] })).status).toBe(400);
      expect((await credit({ salesOrderId: saleId, amount: 10, reason: '' })).status).toBe(400);
    });

    it('payments go against what is left: 565 settles the bill', async () => {
      expect((await admin.post(`/api/v1/sales/${saleId}/payment`, { amount: 600, paymentMethod: 'CASH', dateAd: today })).status).toBe(400);
      expect((await admin.post(`/api/v1/sales/${saleId}/payment`, { amount: 565, paymentMethod: 'CASH', dateAd: today })).status).toBe(201);
      expect((await sale(saleId)).status).toBe('COMPLETED');
      expect(await bal('Accounts Receivable')).toBe(0);
    });

    it("can't cancel a note while that would leave the bill over-paid… it can: the bill is simply due again", async () => {
      // Cancel puts back 565 owed; stock goes back out.
      const c = await admin.patch(`/api/v1/credit-notes/${noteId}/cancel`, { reason: 'Entered by mistake' });
      expect([c.status, c.body.status]).toEqual([200, 'CANCELLED']);
      const s = await sale(saleId);
      expect([Number(s.returnedAmount), s.status]).toEqual([0, 'PARTIALLY_PAID']);
      expect(await bal('VAT Payable')).toBe(130);
      expect(await bal('Sales Returns')).toBe(0);
      expect(await bal('Accounts Receivable')).toBe(565);
      expect(await stock()).toBe(90);
      expect((await admin.patch(`/api/v1/credit-notes/${noteId}/cancel`, { reason: 'Entered by mistake' })).status).toBe(400);
      await balanced();
    });
  });

  describe('credit note on a sale already paid: refund or keep as credit', () => {
    let saleId: string;
    let itemId: string;

    beforeAll(async () => {
      const s = await admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Sita Store', items: riceLine(10, 100), payment: { type: 'FULL', paymentMethod: 'CASH' } });
      saleId = s.body.id;
      itemId = s.body.items[0].id;
    });

    it('refund in cash: cash goes out, the bill stays settled', async () => {
      const cashBefore = await bal('Cash in Hand');
      const tooMuch = await credit({ salesOrderId: saleId, lines: [{ orderItemId: itemId, quantity: 2 }], refund: { amount: 300, paymentMethod: 'CASH' } });
      expect([tooMuch.status, tooMuch.body.message]).toEqual([400, 'Refund is more than was paid in excess (NPR 226)']);
      const res = await credit({ salesOrderId: saleId, lines: [{ orderItemId: itemId, quantity: 2 }], refund: { amount: 226, paymentMethod: 'CASH' } });
      expect(res.status).toBe(201);
      expect(await bal('Cash in Hand')).toBe(cashBefore - 226);
      const s = await sale(saleId);
      expect([Number(s.paidAmount), Number(s.returnedAmount), s.status]).toEqual([904, 226, 'COMPLETED']);
      await balanced();
    });

    it('no refund: the customer has credit with JBL (balance goes below zero)', async () => {
      const res = await credit({ salesOrderId: saleId, amount: 100, reason: 'Overcharged' });
      expect([res.status, Number(res.body.amount), Number(res.body.vatAmount)]).toEqual([201, 113, 13]);
      const sita = (await admin.get('/api/v1/clients')).body.find((c: any) => c.name === 'Sita Store');
      expect(sita.balance.due).toBe(-113);
      const st = (await admin.get(`/api/v1/clients/${sita.id}/statement`)).body;
      expect(st.closingBalance).toBe(-113);
      expect(st.lines.map((l: any) => l.type)).toEqual(['BILL', 'PAYMENT', 'RETURN', 'REFUND', 'RETURN']);
      await balanced();
    });

    it('a bill with a note can not be cancelled until the note is cancelled', async () => {
      const s = await admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Hari', items: riceLine(1, 100) });
      const n = await credit({ salesOrderId: s.body.id, amount: 10 });
      const del = await admin.post(`/api/v1/sales/${s.body.id}/cancel`, { reason: 'Wrong customer' });
      expect([del.status, del.body.message]).toEqual([400, 'This bill has credit notes — cancel them first']);
      await admin.patch(`/api/v1/credit-notes/${n.body.id}/cancel`, { reason: 'Entered by mistake' });
      expect((await admin.post(`/api/v1/sales/${s.body.id}/cancel`, { reason: 'Wrong customer' })).status).toBe(201);
    });
  });

  describe('whole bill returned, and TDS', () => {
    it('returning everything leaves nothing due, VAT fully reversed', async () => {
      const s = await admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Gita', items: [{ inventoryItemId: rice, description: 'Rice', quantity: 3, unitPrice: 33.33 }] });
      const res = await credit({ salesOrderId: s.body.id, lines: [{ orderItemId: s.body.items[0].id, quantity: 3 }] });
      expect(res.status).toBe(201);
      expect(Number(res.body.amount)).toBe(Number(s.body.totalAmount));
      expect(Number(res.body.vatAmount)).toBe(Number(s.body.vatAmount));
      const after = await sale(s.body.id);
      expect([Number(after.returnedAmount), after.status]).toEqual([Number(s.body.totalAmount), 'COMPLETED']);
      expect((await credit({ salesOrderId: s.body.id, amount: 1 })).body.message).toBe('This bill is already fully returned');
    });

    it('a bill with TDS: the TDS still to keep back follows what is left', async () => {
      const s = await admin.post('/api/v1/sales', { dateAd: today, isVat: true, tdsRate: 1.5, clientName: 'Big Hotel', items: [{ description: 'Catering', quantity: 1, unitPrice: 10000 }] });
      expect(Number(s.body.tdsAmount)).toBe(150);
      await credit({ salesOrderId: s.body.id, amount: 4000 });
      const after = await sale(s.body.id);
      expect([Number(after.returnedAmount), Number(after.tdsAmount)]).toEqual([4520, 90]);
      // Customer pays the rest: 6,780 − 90 TDS = 6,690.
      const pay = await admin.post(`/api/v1/sales/${s.body.id}/payment`, { amount: 6690, paymentMethod: 'BANK_TRANSFER', dateAd: today });
      expect(pay.status).toBe(201);
      expect((await sale(s.body.id)).status).toBe('COMPLETED');
      await balanced();
    });
  });

  describe('debit note on a purchase', () => {
    let poId: string;
    let itemId: string;
    let noteId: string;

    beforeAll(async () => {
      const p = await admin.post('/api/v1/purchases', { dateAd: today, isVat: true, vendorName: 'Sagar Suppliers', items: riceLine(50, 80) });
      poId = p.body.id;
      itemId = p.body.items[0].id;
      expect(Number(p.body.totalAmount)).toBe(4520);
    });

    it('20 kg sent back: Accounts Payable and VAT Receivable down, Purchase Returns up, stock out', async () => {
      const ap = await bal('Accounts Payable');
      const vat = await bal('VAT Receivable');
      const s0 = await stock();
      const res = await debit({ purchaseOrderId: poId, lines: [{ orderItemId: itemId, quantity: 20 }] });
      expect([res.status, res.body.message]).toEqual([201, undefined]);
      noteId = res.body.id;
      expect(res.body.debitNoteNumber).toMatch(/^DN\/\d{4}-\d{2}\/0001$/);
      expect([Number(res.body.amount), Number(res.body.vatAmount)]).toEqual([1808, 208]);
      expect(await bal('Accounts Payable')).toBe(ap - 1808);
      expect(await bal('VAT Receivable')).toBe(vat - 208);
      expect(await bal('Purchase Returns')).toBe(1600);
      expect(await stock()).toBe(s0 - 20);
      expect((await purchase(poId)).returnedAmount).toBe('1808');
      expect((await admin.get('/api/v1/purchases/to-pay')).body.totals.all.amount).toBe(2712);
      await balanced();
    });

    it('cannot send back stock that is no longer there', async () => {
      const left = await stock();
      const p = await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Sagar Suppliers', items: riceLine(5, 80) });
      await admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Walk-in', items: riceLine(left + 5, 100), payment: { type: 'FULL', paymentMethod: 'CASH' } });
      const res = await debit({ purchaseOrderId: p.body.id, lines: [{ orderItemId: p.body.items[0].id, quantity: 5 }] });
      expect([res.status, res.body.message]).toEqual([400, 'Not enough stock for "Rice"']);
    });

    it('vendor refunds cash on a paid purchase; cancel puts everything back', async () => {
      await admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Sagar Suppliers', items: [{ description: 'Bags', quantity: 1, unitPrice: 1000 }], payment: { type: 'FULL', paymentMethod: 'CASH' } });
      const paidPo = (await admin.get('/api/v1/purchases')).body.find((x: any) => Number(x.totalAmount) === 1000);
      const cash = await bal('Cash in Hand');
      const res = await debit({ purchaseOrderId: paidPo.id, amount: 200, refund: { amount: 200, paymentMethod: 'CASH' } });
      expect(res.status).toBe(201);
      expect(await bal('Cash in Hand')).toBe(cash + 200);
      expect((await admin.patch(`/api/v1/debit-notes/${res.body.id}/cancel`, { reason: 'Entered by mistake' })).status).toBe(200);
      expect(await bal('Cash in Hand')).toBe(cash);
      expect((await purchase(paidPo.id)).status).toBe('COMPLETED');

      const s0 = await stock();
      expect((await admin.patch(`/api/v1/debit-notes/${noteId}/cancel`, { reason: 'Entered by mistake' })).status).toBe(200);
      expect(await stock()).toBe(s0 + 20);
      expect(await bal('Purchase Returns')).toBe(0);
      await balanced();
    });

    it('lists notes per bill', async () => {
      const list = (await admin.get('/api/v1/debit-notes', { purchaseOrderId: poId })).body;
      expect(list).toHaveLength(1);
      expect(list[0].vendor.name).toBe('Sagar Suppliers');
    });
  });
});
