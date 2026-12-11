import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Payment proof (QR screenshot, cheque photo…) kept on each payment — paid on
// the bill, paid later, or paid from Transactions — for purchases and sales.
describe('Payment proof', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const file = (owner: string, n: number) => `/uploads/${owner}_${String(n).repeat(8)}-1111-4111-8111-${'1'.repeat(12)}.jpg`;
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const proofOf = async (where: object) => (await ctx.prisma.payment.findMany({ where: { companyId, ...where }, orderBy: { createdAt: 'asc' } })).map((p) => p.attachments);

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Proof Co', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  it('purchase: proof paid now and proof of a later payment stay on their own payments; the vendor bill stays separate', async () => {
    const bill = await ok(admin.post('/api/v1/purchases', {
      dateAd: today, isVat: false, vendorName: 'Hari Traders', items: [{ description: 'Paper', quantity: 1, unitPrice: 1000 }],
      attachments: [file(companyId, 9)], // the vendor's bill
      payment: { type: 'PARTIAL', amount: 400, paymentMethod: 'CASH', attachments: [file(companyId, 1)] },
    }));
    await ok(admin.post(`/api/v1/purchases/${bill.id}/payment`, { amount: 600, paymentMethod: 'CASH', dateAd: today, attachments: [file(companyId, 2), file(companyId, 3)] }));
    expect(await proofOf({ purchaseOrderId: bill.id })).toEqual([[file(companyId, 1)], [file(companyId, 2), file(companyId, 3)]]);
    // The vendor's bill is still the purchase's own document (Memo → Purchase Bills), not a payment proof.
    const memo = await ctx.prisma.memoDocument.findFirst({ where: { companyId, category: 'purchase_bill', referenceId: bill.id } });
    expect(JSON.stringify(memo?.attachments)).toContain(file(companyId, 9));
    // Payment history (the bill) returns the proof.
    const full = (await admin.get(`/api/v1/purchases/${bill.id}`)).body;
    expect(full.payments.map((p: any) => p.attachments)).toEqual(expect.arrayContaining([[file(companyId, 1)]]));
  });

  it('sales: proof on received-now and on a later receipt; no proof is fine', async () => {
    const bill = await ok(admin.post('/api/v1/sales', {
      dateAd: today, isVat: false, clientName: 'Gopal Store', items: [{ description: 'Pen', quantity: 1, unitPrice: 500 }],
      payment: { type: 'PARTIAL', amount: 200, paymentMethod: 'CASH', attachments: [file(companyId, 4)] },
    }));
    await ok(admin.post(`/api/v1/sales/${bill.id}/payment`, { amount: 100, paymentMethod: 'CASH', dateAd: today }));
    await ok(admin.post(`/api/v1/sales/${bill.id}/payment`, { amount: 200, paymentMethod: 'CASH', dateAd: today, attachments: [file(companyId, 5)] }));
    expect(await proofOf({ salesOrderId: bill.id })).toEqual([[file(companyId, 4)], null, [file(companyId, 5)]]);
  });

  it('Transactions party payment puts the proof on every part', async () => {
    const vendorId = (await ok(admin.post('/api/v1/vendors', { name: 'Sita Suppliers', openingBalance: 300 }))).id;
    await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorId, vendorName: 'Sita Suppliers', items: [{ description: 'Ink', quantity: 1, unitPrice: 700 }] }));
    await ok(admin.post('/api/v1/party-payments', { kind: 'VENDOR', partyId: vendorId, amount: 1000, paymentMethod: 'CASH', dateAd: today, attachments: [file(companyId, 6)] }));
    const parts = await ctx.prisma.payment.findMany({ where: { companyId, OR: [{ vendorId }, { purchaseOrder: { vendorId } }] } });
    expect(parts.length).toBe(2); // opening balance + the bill
    expect(parts.every((p) => JSON.stringify(p.attachments) === JSON.stringify([file(companyId, 6)]))).toBe(true);
  });

  it("refuses another company's files and too many files", async () => {
    const other = (await createCompany(ctx.prisma, { name: 'Other Co', businessType: 'RETAIL', modules: [] })).id;
    const bill = await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'X', items: [{ description: 'A', quantity: 1, unitPrice: 100 }] }));
    const pay = (attachments: unknown) => admin.post(`/api/v1/purchases/${bill.id}/payment`, { amount: 10, paymentMethod: 'CASH', dateAd: today, attachments });
    expect((await pay([file(other, 1)])).status).toBe(400);
    expect((await pay(['https://evil.example/x.jpg'])).status).toBe(400);
    expect((await pay(Array.from({ length: 11 }, (_, i) => file(companyId, i % 9 + 1)))).status).toBe(400);
    expect((await admin.post('/api/v1/sales', {
      dateAd: today, isVat: false, clientName: 'Y', items: [{ description: 'B', quantity: 1, unitPrice: 100 }],
      payment: { type: 'FULL', paymentMethod: 'CASH', attachments: [file(other, 1)] },
    })).status).toBe(400);
    // Nothing was paid by the refused attempts.
    expect(await proofOf({ purchaseOrderId: bill.id })).toEqual([]);
  });
});
