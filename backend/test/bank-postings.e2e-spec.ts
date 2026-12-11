import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { createSchool, billAndRelease } from './helpers/school';

const S = '/api/v1/school';
import { moveFeeReceiptsToBanks } from '../core/maintenance/move-fee-receipts-to-banks';

// Money "by bank" leaves (or reaches) the bank it really went through — never
// a shared "Bank Account" — so each bank's balance matches its statement.
describe('Bank postings', () => {
  let ctx: TestContext;
  const today = nepalToday();
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const balance = async (companyId: string, name: string) =>
    Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: { contains: name } } }))?.currentBalance ?? 0);

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('a shop with two banks', () => {
    let admin: Api;
    let companyId: string;
    let nabil: string;
    let nic: string;
    beforeAll(async () => {
      companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
      admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
      nabil = (await ok(admin.post('/api/v1/bank-accounts', { bankName: 'Nabil Bank', accountNumber: '001', openingBalance: 100000 }))).id;
      nic = (await ok(admin.post('/api/v1/bank-accounts', { bankName: 'NIC Asia', accountNumber: '002', openingBalance: 100000 }))).id;
    });

    it('customs on an import is paid from the chosen bank', async () => {
      await ok(admin.post('/api/v1/purchases', {
        dateAd: today, isVat: true, vendorName: 'China Export', items: [{ description: 'Phones', quantity: 1, unitPrice: 50000 }],
        customs: { duty: 5000, vat: 7150, declarationNumber: 'PP-1', paymentMethod: 'BANK_TRANSFER', bankAccountId: nic },
      }));
      expect([await balance(companyId, 'NIC Asia'), await balance(companyId, 'Nabil')]).toEqual([100000 - 12150, 100000]);
      expect(await balance(companyId, 'Bank Account')).toBe(0);
    });

    it('with two banks, customs by bank must say which', async () => {
      const r = await admin.post('/api/v1/purchases', {
        dateAd: today, isVat: true, vendorName: 'China Export', items: [{ description: 'x', quantity: 1, unitPrice: 100 }],
        customs: { duty: 10, vat: 0, paymentMethod: 'BANK_TRANSFER' },
      });
      expect([r.status, r.body.message]).toEqual([400, 'Choose which bank account']);
    });

    it('a TDS deposit leaves the bank it was paid from', async () => {
      await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Shyam Design', vendorPanVat: '609876543', tdsRate: 15, items: [{ description: 'Design', quantity: 1, unitPrice: 20000 }], payment: { type: 'FULL', paymentMethod: 'CASH' } }));
      const before = await balance(companyId, 'Nabil');
      const dep = await ok(admin.post('/api/v1/tds/deposit', { kind: 'TDS', amount: 3000, paymentMethod: 'BANK_TRANSFER', dateAd: today, reference: 'IRD-1', bankAccountId: nabil }));
      expect(dep.bankAccountId).toBe(nabil);
      expect(await balance(companyId, 'Nabil')).toBe(before - 3000);
      expect(await balance(companyId, 'TDS Payable')).toBe(0);
      expect(await balance(companyId, 'Bank Account')).toBe(0);
    });

    it('a guarantee\'s margin shows under investing in Cash Flow', async () => {
      await ok(admin.post('/api/v1/bank-guarantees', { direction: 'GIVEN', kind: 'PERFORMANCE', bgNumber: 'BG-1', partyName: 'Nepal Telecom', amount: 500000, marginAmount: 50000, commission: 2500, issuedDateAd: today, expiryDateAd: '2027-06-01', bankAccountId: nabil }));
      const cf = await ok(admin.get('/api/v1/reports/cash-flow', { dateFrom: today, dateTo: today }));
      expect(cf.lines.INVESTING).toEqual(expect.arrayContaining([expect.objectContaining({ amount: -50000 })]));
      expect(cf.lines.OPERATING.some((l: any) => /margin/i.test(l.label))).toBe(false);
    });
  });

  describe('a school', () => {
    it('a fee paid by bank goes into that bank; old receipts in the shared account are moved', async () => {
      const school = await createSchool(ctx, 2);
      const inv = await billAndRelease(school, 3000);
      const { admin, companyId, students } = school;
      const bank = (await ok(admin.post('/api/v1/bank-accounts', { bankName: 'Global IME', accountNumber: '003', openingBalance: 0 }))).id;
      await ok(admin.patch(`${S}/fee-invoices/${inv[students[0].id].id}/payment`, { amount: 3000, method: 'BANK', bankAccountId: bank }));
      expect(await balance(companyId, 'Global IME')).toBe(3000);
      expect(await balance(companyId, 'Bank Account')).toBe(0);

      // An older receipt, posted the old way into the shared "Bank Account":
      await ok(admin.patch(`${S}/fee-invoices/${inv[students[1].id].id}/payment`, { amount: 3000, method: 'BANK', bankAccountId: bank }));
      const shared = await ctx.prisma.ledgerAccount.create({ data: { companyId, accountName: 'Bank Account', accountType: 'ASSET', isSystem: true, currentBalance: 3000 } });
      const ledgerId = (await ctx.prisma.bankAccount.findUnique({ where: { id: bank } }))!.ledgerAccountId!;
      const payment = await ctx.prisma.feePayment.findFirst({ where: { invoiceId: inv[students[1].id].id } });
      await ctx.prisma.ledgerEntry.updateMany({ where: { referenceType: 'FEE_PAYMENT', referenceId: payment!.id, accountId: ledgerId }, data: { accountId: shared.id } });
      await ctx.prisma.ledgerAccount.update({ where: { id: ledgerId }, data: { currentBalance: { decrement: 3000 } } });

      expect(await moveFeeReceiptsToBanks(ctx.prisma as any)).toEqual({ moved: 1, lockedYear: 0 });
      expect([await balance(companyId, 'Global IME'), Number((await ctx.prisma.ledgerAccount.findUnique({ where: { id: shared.id } }))!.currentBalance)]).toEqual([6000, 0]);
      expect(await moveFeeReceiptsToBanks(ctx.prisma as any)).toEqual({ moved: 0, lockedYear: 0 }); // safe to run again
    });
  });
});
