import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { ledgerTotals } from './helpers/school';
import { purgeRecycleBin } from '../src/application/services/recycle-bin.service.impl';

// VAT Act s.29(1)(छ२) (Finance Ordinance 2083): billing software that lets a
// bill be deleted or altered costs the business Rs 5 lakh. So an issued bill
// (or credit / debit note) is never removed or rewritten: a mistake is fixed
// by CANCELLING it — it stays on record, marked cancelled with a reason, and
// the ledger gets reversing entries dated the day it was cancelled (a VAT
// period already filed is never rewritten).
describe('Issued bills are locked (cancel, never delete or alter)', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let rice: string;
  const today = nepalToday();
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const stock = async () => Number((await ctx.prisma.inventoryItem.findUnique({ where: { id: rice } }))!.quantity);
  const balance = async (name: string) => Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);
  const riceLine = (quantity: number, unitPrice: number) => [{ inventoryItemId: rice, description: 'Rice', quantity, unitPrice }];
  const balanced = async () => {
    const t = await ledgerTotals(admin);
    expect(t.debit).toBeCloseTo(t.credit, 2);
  };
  const daysAgo = (n: number) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Lock Co', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    rice = (await ok(admin.post('/api/v1/inventory', { itemName: 'Rice', unit: 'kg', quantity: 0, unitPurchasePrice: 80 }))).id;
    await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Stock Vendor', items: riceLine(100, 80), payment: { type: 'FULL', paymentMethod: 'CASH' } }));
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('editing an issued bill', () => {
    let saleId: string;
    let purchaseId: string;
    beforeAll(async () => {
      saleId = (await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Ram Kirana', clientPanVat: '301234567', items: riceLine(2, 100) }))).id;
      purchaseId = (await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: true, vendorName: 'Himal Traders', vendorPanVat: '600111222', vendorBillNumber: 'HT-1', items: riceLine(5, 80) }))).id;
    });

    it.each([
      ['clientName', 'Someone Else'], ['clientPanVat', '999999999'], ['clientAddress', 'Pokhara'], ['clientContact', '9811111111'], ['dateAd', daysAgo(3)],
    ])('a sale\'s %s cannot be changed', async (field, value) => {
      const res = await admin.put(`/api/v1/sales/${saleId}`, { [field]: value });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/cancel/i);
    });

    it.each([
      ['vendorName', 'Other Traders'], ['vendorPanVat', '999999999'], ['vendorBillNumber', 'HT-2'], ['dateAd', daysAgo(3)],
    ])('a purchase\'s %s cannot be changed', async (field, value) => {
      const res = await admin.put(`/api/v1/purchases/${purchaseId}`, { [field]: value });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/cancel/i);
    });

    it('sending the same value back (a whole form) is fine; notes and due date can change', async () => {
      const due = daysAgo(-10);
      const res = await admin.put(`/api/v1/sales/${saleId}`, { clientName: 'Ram Kirana', clientPanVat: '301234567', dateAd: today, notes: 'Deliver Friday', dueDate: due });
      expect(res.status).toBe(200);
      expect([res.body.notes, res.body.dueDate.slice(0, 10)]).toEqual(['Deliver Friday', due]);
      const p = await admin.put(`/api/v1/purchases/${purchaseId}`, { vendorName: 'Himal Traders', notes: 'Box 2', orderedBy: 'Hari' });
      expect([p.status, p.body.notes, p.body.orderedBy]).toEqual([200, 'Box 2', 'Hari']);
    });

    it('DELETE is refused: bills are cancelled, not deleted', async () => {
      const s = await admin.del(`/api/v1/sales/${saleId}`);
      expect(s.status).toBe(400);
      expect(s.body.message).toMatch(/cancel/i);
      expect((await admin.del(`/api/v1/purchases/${purchaseId}`)).status).toBe(400);
      expect((await admin.get(`/api/v1/sales/${saleId}`)).body.status).toBe('PENDING');
    });
  });

  describe('cancelling a sale', () => {
    let saleId: string;
    let invoiceNumber: string;
    let originalEntries: number;

    beforeAll(async () => {
      const s = await ok(admin.post('/api/v1/sales', { dateAd: daysAgo(2), isVat: true, clientName: 'Gopal Store', items: riceLine(4, 100) }));
      saleId = s.id;
      invoiceNumber = s.invoiceNumber;
      originalEntries = await ctx.prisma.ledgerEntry.count({ where: { companyId, referenceType: 'SALES_ORDER', referenceId: saleId } });
    });

    it('needs a reason', async () => {
      expect((await admin.post(`/api/v1/sales/${saleId}/cancel`, {})).status).toBe(400);
      expect((await admin.post(`/api/v1/sales/${saleId}/cancel`, { reason: '   ' })).status).toBe(400);
    });

    it('stays on record as CANCELLED with its reason; stock comes back; books net to zero', async () => {
      const stockBefore = await stock();
      const vatBefore = await balance('VAT Payable');
      const arBefore = await balance('Accounts Receivable');
      const res = await admin.post(`/api/v1/sales/${saleId}/cancel`, { reason: 'Wrong customer' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Wrong customer' });
      expect(res.body.cancelledAt).toBeTruthy();
      expect(await stock()).toBe(stockBefore + 4);
      expect(await balance('VAT Payable')).toBeCloseTo(vatBefore - 52, 2);
      expect(await balance('Accounts Receivable')).toBeCloseTo(arBefore - 452, 2);

      // The original entries are kept (dated the bill day); the reversal is dated today.
      const original = await ctx.prisma.ledgerEntry.findMany({ where: { companyId, referenceType: 'SALES_ORDER', referenceId: saleId } });
      expect(original.length).toBe(originalEntries);
      expect(original.every((e) => e.dateAd.toISOString().slice(0, 10) === daysAgo(2))).toBe(true);
      const reversal = await ctx.prisma.ledgerEntry.findMany({ where: { companyId, referenceType: 'SALES_ORDER_CANCEL', referenceId: saleId } });
      expect(reversal.length).toBe(originalEntries);
      expect(reversal.every((e) => e.dateAd.toISOString().slice(0, 10) === today)).toBe(true);
      const net = [...original, ...reversal].reduce((s, e) => s + Number(e.debit) - Number(e.credit), 0);
      expect(net).toBeCloseTo(0, 2);
      await balanced();
    });

    it('is still listed and printable (marked cancelled), but takes no payment, note or second cancel', async () => {
      const listed = (await ok(admin.get('/api/v1/sales'))).find((s: any) => s.id === saleId);
      expect(listed?.status).toBe('CANCELLED');
      expect((await ok(admin.get(`/api/v1/sales/${saleId}/print`))).status).toBe('CANCELLED');
      expect((await admin.post(`/api/v1/sales/${saleId}/payment`, { amount: 10, paymentMethod: 'CASH', dateAd: today })).status).toBeGreaterThanOrEqual(400);
      expect((await admin.post('/api/v1/credit-notes', { salesOrderId: saleId, dateAd: today, reason: 'x', amount: 10 })).status).toBeGreaterThanOrEqual(400);
      expect((await admin.post(`/api/v1/sales/${saleId}/cancel`, { reason: 'again' })).status).toBe(400);
    });

    it('does not count in what the client owes, and its number is never reused', async () => {
      const client = (await ok(admin.get('/api/v1/clients'))).find((c: any) => c.name === 'Gopal Store');
      expect(client.balance.due).toBe(0);
      const next = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Walk-in', items: riceLine(1, 100), payment: { type: 'FULL', paymentMethod: 'CASH' } }));
      expect(next.invoiceNumber).not.toBe(invoiceNumber);
    });

    it('never appears in the Recycle Bin, so it cannot be restored or deleted for good', async () => {
      const bin = await ok(admin.get('/api/v1/recycle-bin'));
      expect(JSON.stringify(bin)).not.toContain(saleId);
      expect((await admin.post('/api/v1/recycle-bin/restore', { id: saleId, type: 'sales', companyId })).status).toBe(404);
      await ok(admin.del('/api/v1/recycle-bin/empty'));
      await purgeRecycleBin(ctx.prisma, companyId, 0);
      expect(await ctx.prisma.salesOrder.findUnique({ where: { id: saleId } })).not.toBeNull();
    });

    it('VAT register: the bill stays in its own period; a minus "cancelled" line goes in the period it was cancelled', async () => {
      const reg = await ok(admin.get('/api/v1/reports/vat-register', { from: daysAgo(2), to: daysAgo(2) }));
      const row = reg.sales.find((r: any) => r.number === invoiceNumber && !r.isCancellation);
      expect(row).toMatchObject({ total: 452, taxable: 400, vat: 52, cancelled: true });
      const todayReg = await ok(admin.get('/api/v1/reports/vat-register', { from: today, to: today }));
      const minus = todayReg.sales.find((r: any) => r.number === invoiceNumber && r.isCancellation);
      expect(minus).toMatchObject({ total: -452, taxable: -400, vat: -52 });
      const both = await ok(admin.get('/api/v1/reports/vat-register', { from: daysAgo(2), to: today }));
      const lines = both.sales.filter((r: any) => r.number === invoiceNumber);
      expect(lines.reduce((s: number, r: any) => s + r.vat, 0)).toBeCloseTo(0, 2);
    });
  });

  describe('cancel is refused when the bill has moved on', () => {
    it('a bill with a payment: use a credit note instead', async () => {
      const s = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Paid Co', items: riceLine(1, 100), payment: { type: 'FULL', paymentMethod: 'CASH' } }));
      const res = await admin.post(`/api/v1/sales/${s.id}/cancel`, { reason: 'x' });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/credit note/i);
    });

    it('a bill with an open credit note: cancel the note first', async () => {
      const s = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Noted Co', items: riceLine(2, 100) }));
      await ok(admin.post('/api/v1/credit-notes', { salesOrderId: s.id, dateAd: today, reason: 'Damaged', amount: 50 }));
      expect((await admin.post(`/api/v1/sales/${s.id}/cancel`, { reason: 'x' })).status).toBe(400);
    });

    it('a cashier cannot cancel', async () => {
      const cashier = (await loginAs(ctx, companyId, 'STAFF', ['SALES'])).api;
      const s = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Staff Co', items: riceLine(1, 100) }));
      expect((await cashier.post(`/api/v1/sales/${s.id}/cancel`, { reason: 'x' })).status).toBe(403);
    });
  });

  describe('cancelling a purchase', () => {
    it('stock goes back out; payable and VAT credit come back off; record kept', async () => {
      const p = await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: true, vendorName: 'Cancel Vendor', items: riceLine(10, 80) }));
      const stockBefore = await stock();
      const vatBefore = await balance('VAT Receivable');
      const res = await admin.post(`/api/v1/purchases/${p.id}/cancel`, { reason: 'Entered twice' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Entered twice' });
      expect(await stock()).toBe(stockBefore - 10);
      expect(await balance('VAT Receivable')).toBeCloseTo(vatBefore - 104, 2);
      expect(await ctx.prisma.ledgerEntry.count({ where: { companyId, referenceType: 'PURCHASE_ORDER_CANCEL', referenceId: p.id } })).toBeGreaterThan(0);
      expect((await ok(admin.get('/api/v1/purchases'))).find((x: any) => x.id === p.id)?.status).toBe('CANCELLED');
      await balanced();
    });

    it('refused when the stock it brought in has been sold since', async () => {
      const item = (await ok(admin.post('/api/v1/inventory', { itemName: 'Sugar', unit: 'kg', quantity: 0, unitPurchasePrice: 50 }))).id;
      const p = await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Sugar Vendor', items: [{ inventoryItemId: item, description: 'Sugar', quantity: 3, unitPrice: 50 }] }));
      await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Sugar Buyer', items: [{ inventoryItemId: item, description: 'Sugar', quantity: 3, unitPrice: 60 }], payment: { type: 'FULL', paymentMethod: 'CASH' } }));
      expect((await admin.post(`/api/v1/purchases/${p.id}/cancel`, { reason: 'x' })).status).toBe(400);
    });
  });

  describe('credit / debit notes are cancelled the same way', () => {
    it('cancelling a note needs a reason, keeps its entries and books the reversal today', async () => {
      const s = await ok(admin.post('/api/v1/sales', { dateAd: daysAgo(1), isVat: true, clientName: 'Note Co', items: riceLine(3, 100) }));
      const note = await ok(admin.post('/api/v1/credit-notes', { salesOrderId: s.id, dateAd: daysAgo(1), reason: 'Returned', lines: [{ orderItemId: s.items[0].id, quantity: 1 }] }));
      const posted = await ctx.prisma.ledgerEntry.count({ where: { companyId, referenceType: 'CREDIT_NOTE', referenceId: note.id } });
      expect((await admin.patch(`/api/v1/credit-notes/${note.id}/cancel`, {})).status).toBe(400);
      const res = await admin.patch(`/api/v1/credit-notes/${note.id}/cancel`, { reason: 'Customer kept it' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Customer kept it' });
      expect(await ctx.prisma.ledgerEntry.count({ where: { companyId, referenceType: 'CREDIT_NOTE', referenceId: note.id } })).toBe(posted);
      const reversal = await ctx.prisma.ledgerEntry.findMany({ where: { companyId, referenceType: 'CREDIT_NOTE_CANCEL', referenceId: note.id } });
      expect(reversal.length).toBe(posted);
      expect(reversal.every((e) => e.dateAd.toISOString().slice(0, 10) === today)).toBe(true);
      // VAT register: the note stays in its own period; the cancellation is a line today.
      const then = await ok(admin.get('/api/v1/reports/vat-register', { from: daysAgo(1), to: daysAgo(1) }));
      expect(then.sales.find((r: any) => r.number === note.creditNoteNumber && !r.isCancellation)).toMatchObject({ vat: -13, cancelled: true });
      const now = await ok(admin.get('/api/v1/reports/vat-register', { from: today, to: today }));
      expect(now.sales.find((r: any) => r.number === note.creditNoteNumber && r.isCancellation)).toMatchObject({ vat: 13 });
      await balanced();
    });
  });

  describe('Recycle Bin and bills deleted before this change', () => {
    it('an old deleted bill can still be restored, but never deleted for good (by hand, emptying or the nightly purge)', async () => {
      const p = await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Legacy Vendor', items: riceLine(1, 80) }));
      // As the old DELETE left it: soft-deleted, not cancelled.
      await ctx.prisma.purchaseOrder.update({ where: { id: p.id }, data: { deletedAt: new Date(Date.now() - 400 * 86400000) } });
      expect((await admin.post('/api/v1/recycle-bin/delete-many', { companyId, items: [{ id: p.id, type: 'purchase' }] })).status).toBe(400);
      expect((await admin.del(`/api/v1/recycle-bin/${p.id}`, { type: 'purchase' })).status).toBe(400);
      await ok(admin.del('/api/v1/recycle-bin/empty'));
      await purgeRecycleBin(ctx.prisma, companyId, 0);
      expect(await ctx.prisma.purchaseOrder.findUnique({ where: { id: p.id } })).not.toBeNull();
    });
  });
});
