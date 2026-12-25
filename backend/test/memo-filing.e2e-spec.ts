import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Papers filed in Memo for you: the vendor's bill (purchase or fixed asset),
// files on a sales bill, and payment proof given on one bill. They show the
// bill number and amount, and follow the bill to the Recycle Bin and back.
describe('Memo filing', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const file = (n: number) => `/uploads/${companyId}_${String(n).repeat(8)}-1111-4111-8111-${'1'.repeat(12)}.jpg`;
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const memos = (referenceId: string, all = false) => ctx.prisma.memoDocument.findMany({ where: { companyId, referenceId, ...(all ? {} : { deletedAt: null }) }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Memo Co', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  it('fixed asset: the vendor bill goes to Purchase Bills with the asset, number and amount; removing the asset keeps the (now cancelled) bill\'s paper', async () => {
    const asset = await ok(admin.post('/api/v1/fixed-assets', {
      assetName: 'Lenovo ThinkPad', purchaseDateAd: today, cost: 100000, isVat: true, usefulLifeYears: 5,
      vendorName: 'ITTI', vendorBillNumber: 'ITTI-778', payment: { type: 'CREDIT' }, attachments: [file(1)],
    }));
    const billId = asset.purchaseOrder.id;
    const [memo] = await memos(billId);
    expect(memo).toMatchObject({ category: 'purchase_bill', vendorName: 'ITTI', linkedReference: `${asset.purchaseOrder.orderNumber} · vendor bill ITTI-778` });
    expect(memo.title).toContain('Fixed asset - Lenovo ThinkPad');
    expect(Number(memo.amount)).toBe(113000);
    expect(JSON.stringify(memo.attachments)).toContain(file(1));

    // The bill is cancelled, not deleted (VAT Act s.29): it and its paper stay on record.
    await ok(admin.del(`/api/v1/fixed-assets/${asset.id}`));
    expect(await memos(billId)).toHaveLength(1);
    expect((await ctx.prisma.purchaseOrder.findUnique({ where: { id: billId } }))?.status).toBe('CANCELLED');
  });

  it('the bill lists say which bills have their paper filed (📎)', async () => {
    const withFile = await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Hari Traders', items: [{ description: 'Ink', quantity: 1, unitPrice: 300 }], attachments: [file(5)] }));
    const without = await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Hari Traders', items: [{ description: 'Pen', quantity: 1, unitPrice: 100 }] }));
    const sale = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Gopal Store', items: [{ description: 'Pen', quantity: 1, unitPrice: 150 }], attachments: [file(6)] }));
    const purchases = await ok(admin.get('/api/v1/purchases'));
    expect(purchases.find((b: any) => b.id === withFile.id).billFiles).toEqual([file(5)]);
    expect(purchases.find((b: any) => b.id === without.id).billFiles).toEqual([]);
    expect((await ok(admin.get('/api/v1/sales'))).find((b: any) => b.id === sale.id).billFiles).toEqual([file(6)]);
  });

  it('no file, no Memo entry', async () => {
    const asset = await ok(admin.post('/api/v1/fixed-assets', {
      assetName: 'Chair', purchaseDateAd: today, cost: 5000, isVat: false, usefulLifeYears: 5, vendorName: 'ITTI', payment: { type: 'CREDIT' },
    }));
    expect(await memos(asset.purchaseOrder.id)).toHaveLength(0);
  });

  it('paid-now proof goes to Supporting Documents; a later payment on the bill too', async () => {
    const bill = await ok(admin.post('/api/v1/purchases', {
      dateAd: today, isVat: false, vendorName: 'Hari Traders', items: [{ description: 'Paper', quantity: 1, unitPrice: 1000 }],
      payment: { type: 'PARTIAL', amount: 400, paymentMethod: 'CASH', attachments: [file(2)] },
    }));
    await ok(admin.post(`/api/v1/purchases/${bill.id}/payment`, { amount: 600, paymentMethod: 'CASH', dateAd: today, attachments: [file(3)] }));
    const docs = await memos(bill.id);
    expect(docs.map((d) => [d.category, d.linkedReference, Number(d.amount)])).toEqual([
      ['supporting_doc', bill.orderNumber, 400],
      ['supporting_doc', bill.orderNumber, 600],
    ]);
    expect(docs[0].title).toContain('Payment to Hari Traders');
  });

  it('sales bill: files go to Sales Bills; a cancelled bill keeps them filed (it stays on record)', async () => {
    const sale = await ok(admin.post('/api/v1/sales', {
      dateAd: today, isVat: false, clientName: 'Gopal Store', items: [{ description: 'Pen', quantity: 2, unitPrice: 250 }], attachments: [file(4)],
    }));
    const [memo] = await memos(sale.id);
    expect(memo).toMatchObject({ category: 'sales_bill', clientName: 'Gopal Store', linkedReference: sale.invoiceNumber });
    expect(Number(memo.amount)).toBe(500);

    await ok(admin.post(`/api/v1/sales/${sale.id}/cancel`, { reason: 'Wrong customer' }));
    expect(await memos(sale.id)).toHaveLength(1);
  });
});
