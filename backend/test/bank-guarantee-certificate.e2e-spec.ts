import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// The bank guarantee certificate (photo / PDF): kept on the guarantee and in
// Memo → Supporting Documents; it can be added or changed later, even after
// the guarantee has ended.
describe('Bank guarantee certificate', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const file = (n: number) => `/uploads/${companyId}_${String(n).repeat(8)}-1111-4111-8111-${'1'.repeat(12)}.jpg`;
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const memos = (referenceId: string) => ctx.prisma.memoDocument.findMany({ where: { companyId, referenceId, deletedAt: null } });
  const give = (extra: object = {}) => ok(admin.post('/api/v1/bank-guarantees', {
    direction: 'GIVEN', kind: 'BID', bgNumber: `BG-${Math.random().toString(36).slice(2, 7)}`, partyName: 'District Hospital', amount: 500000,
    marginAmount: 50000, commission: 2000, issuedDateAd: today, expiryDateAd: '2027-06-30', purpose: 'Medicine tender', ...extra,
  }));

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'BG Co', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    await ok(admin.post('/api/v1/bank-accounts', { bankName: 'Nabil Bank', accountNumber: '001', openingBalance: 100000 }));
  });
  afterAll(async () => { await ctx.app.close(); });

  it('saved with the guarantee and filed in Memo as a certificate', async () => {
    const bg = await give({ attachments: [file(1)] });
    expect(bg.attachments).toEqual([file(1)]);
    const [memo] = await memos(bg.id);
    expect(memo).toMatchObject({ category: 'supporting_doc', docType: 'certificate', clientName: 'District Hospital', linkedReference: `BG ${bg.bgNumber}` });
    expect(Number(memo.amount)).toBe(500000);
  });

  it('added later, replaced, and removed — even after the guarantee is released', async () => {
    const bg = await give();
    expect(await memos(bg.id)).toHaveLength(0);
    await ok(admin.post(`/api/v1/bank-guarantees/${bg.id}/release`, {}));
    await ok(admin.patch(`/api/v1/bank-guarantees/${bg.id}`, { attachments: [file(2)] }));
    await ok(admin.patch(`/api/v1/bank-guarantees/${bg.id}`, { attachments: [file(3)] }));
    const docs = await memos(bg.id);
    expect(docs).toHaveLength(1);
    expect(JSON.stringify(docs[0].attachments)).toContain(file(3));
    await ok(admin.patch(`/api/v1/bank-guarantees/${bg.id}`, { attachments: [] }));
    expect(await memos(bg.id)).toHaveLength(0);
    expect((await ctx.prisma.bankGuarantee.findUnique({ where: { id: bg.id } }))!.attachments).toBeNull();
  });

  it("refuses another company's file", async () => {
    const res = await admin.post('/api/v1/bank-guarantees', {
      bgNumber: 'BG-X', partyName: 'X', amount: 1000, issuedDateAd: today, expiryDateAd: '2027-06-30',
      attachments: ['/uploads/00000000-0000-4000-8000-000000000000_11111111-1111-4111-8111-111111111111.jpg'],
    });
    expect(res.status).toBe(400);
  });
});
