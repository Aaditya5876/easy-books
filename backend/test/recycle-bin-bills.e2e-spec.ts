import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { LedgerPostingService } from '../src/application/services/ledger-posting.service';
import { moveStockTx } from '../core/utils/stock-moves';

// Bills are no longer deleted (they are cancelled — see bill-lock.e2e-spec),
// but bills deleted BEFORE that are still in clients' Recycle Bins. Restoring
// one brings back all of it: its ledger entries and its stock, not only the
// row. A bill that can't come back safely is refused and stays in the bin.
describe('Recycle Bin: restoring bills', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let rice: string;
  const today = nepalToday();
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const stock = async () => Number((await ctx.prisma.inventoryItem.findUnique({ where: { id: rice } }))!.quantity);
  const entries = (referenceType: string, referenceId: string) => ctx.prisma.ledgerEntry.count({ where: { companyId, referenceType, referenceId } });
  const balance = async (name: string) => Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);
  const restore = (id: string, type: string) => admin.post('/api/v1/recycle-bin/restore', { id, type, companyId });
  // What the old DELETE /sales|purchases/:id did: entries out, stock back, a
  // quotation it came from open again, soft-deleted into the bin.
  const legacyDelete = async (kind: 'sales' | 'purchase', id: string) => {
    const ledger = ctx.app.get(LedgerPostingService);
    await ctx.prisma.$transaction(async (tx) => {
      const order: any = kind === 'sales'
        ? await tx.salesOrder.findUniqueOrThrow({ where: { id }, include: { items: true } })
        : await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { items: true } });
      await ledger.reverseEntriesTx(tx, companyId, kind === 'sales' ? 'SALES_ORDER' : 'PURCHASE_ORDER', id);
      for (const item of order.items) {
        if (item.inventoryItemId) await moveStockTx(tx, companyId, { itemId: item.inventoryItemId, change: (kind === 'sales' ? 1 : -1) * Number(item.quantity), reason: 'deleted' });
      }
      if (kind === 'sales') {
        await tx.salesOrder.update({ where: { id }, data: { deletedAt: new Date() } });
        await tx.quotation.updateMany({ where: { companyId, status: 'CONVERTED', salesOrderId: id }, data: { status: 'ACTIVE', remark: 'QUOTED', salesOrderId: null } });
      } else {
        await tx.purchaseOrder.update({ where: { id }, data: { deletedAt: new Date() } });
      }
    });
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Bin Co', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    rice = (await ok(admin.post('/api/v1/inventory', { itemName: 'Rice', unit: 'kg', quantity: 0, unitPurchasePrice: 80 }))).id;
  });
  afterAll(async () => { await ctx.app.close(); });

  it('purchase: stock and ledger go with the delete and come back with the restore', async () => {
    const bill = await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Hari Traders', items: [{ inventoryItemId: rice, description: 'Rice', quantity: 10, unitPrice: 80 }] }));
    const posted = await entries('PURCHASE_ORDER', bill.id);
    const payable = await balance('Accounts Payable');
    expect([await stock(), posted > 0]).toEqual([10, true]);

    await legacyDelete('purchase', bill.id);
    expect([await stock(), await entries('PURCHASE_ORDER', bill.id), await balance('Accounts Payable')]).toEqual([0, 0, payable - 800]);

    await ok(restore(bill.id, 'purchase'));
    expect([await stock(), await entries('PURCHASE_ORDER', bill.id), await balance('Accounts Payable')]).toEqual([10, posted, payable]);
    expect((await ok(admin.get('/api/v1/vendors'))).find((v: any) => v.name === 'Hari Traders').balance.due).toBe(800);
  });

  it('sale: stock goes out again and the sale is booked again', async () => {
    const sale = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Gopal Store', items: [{ inventoryItemId: rice, description: 'Rice', quantity: 4, unitPrice: 100 }] }));
    const posted = await entries('SALES_ORDER', sale.id);
    await legacyDelete('sales', sale.id);
    expect([await stock(), await entries('SALES_ORDER', sale.id)]).toEqual([10, 0]);
    await ok(restore(sale.id, 'sales'));
    expect([await stock(), await entries('SALES_ORDER', sale.id)]).toEqual([6, posted]);
  });

  it('a sale is refused when its stock has been sold since; it stays in the bin', async () => {
    const sale = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Gopal Store', items: [{ inventoryItemId: rice, description: 'Rice', quantity: 6, unitPrice: 100 }] }));
    await legacyDelete('sales', sale.id); // stock back to 6
    await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Ram Kirana', items: [{ inventoryItemId: rice, description: 'Rice', quantity: 5, unitPrice: 100 }] }));
    expect((await restore(sale.id, 'sales')).status).toBe(400);
    expect((await ctx.prisma.salesOrder.findUnique({ where: { id: sale.id } }))!.deletedAt).not.toBeNull();
    expect([await stock(), await entries('SALES_ORDER', sale.id)]).toEqual([1, 0]);
  });

  it('a sale from a quotation: billed again on restore, refused if the quotation was billed anew', async () => {
    const quote = (n: string) => ok(admin.post('/api/v1/quotations', {
      clientName: 'Hari Stores', dateAd: today, validUntil: '2026-12-31', quotationNumber: n, isVat: false,
      items: [{ description: 'Service', quantity: 1, unitPrice: 500 }], laborItems: [], remark: 'QUOTED', totalAmount: 0,
    }));
    const q1 = await quote('QT-R1');
    const s1 = await ok(admin.post(`/api/v1/quotations/${q1.id}/convert`));
    await legacyDelete('sales', s1.id);
    await ok(restore(s1.id, 'sales'));
    expect(await ctx.prisma.quotation.findUnique({ where: { id: q1.id } })).toMatchObject({ status: 'CONVERTED', salesOrderId: s1.id });

    const q2 = await quote('QT-R2');
    const s2 = await ok(admin.post(`/api/v1/quotations/${q2.id}/convert`));
    await legacyDelete('sales', s2.id);
    await ok(admin.post(`/api/v1/quotations/${q2.id}/convert`)); // billed anew
    const res = await restore(s2.id, 'sales');
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('billed again');
  });

  it("a removed fixed asset's bill is cancelled, not binned: nothing to restore", async () => {
    const asset = await ok(admin.post('/api/v1/fixed-assets', { assetName: 'Desk', purchaseDateAd: today, cost: 5000, isVat: false, usefulLifeYears: 5, vendorName: 'Furni', payment: { type: 'CREDIT' } }));
    await ok(admin.del(`/api/v1/fixed-assets/${asset.id}`));
    expect((await restore(asset.purchaseOrder.id, 'purchase')).status).toBe(404);
  });

  it('Restore all brings back what it can and lists what it could not', async () => {
    const res = await ok(admin.post('/api/v1/recycle-bin/restore-all', { companyId }));
    expect(res.skipped.map((s: any) => s.type).sort()).toEqual(['sales', 'sales']);
    expect(await stock()).toBe(1);
  });
});
