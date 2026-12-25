import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';

// Import (CIF / landed cost) on a purchase and export on a sale: foreign
// currency, costs paid to others, landed cost into stock, fixed / floating
// exchange rate (forex gain / loss when paid at a different rate).
describe('Import / export bills', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let bankId: string;
  const today = nepalToday();
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const fail = async (p: Promise<any>) => { const r = await p; return [r.status, r.body.message]; };
  const balance = async (name: string) =>
    Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);
  const BANK = 'Nabil Bank (001)';

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Himal Traders', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    bankId = (await ok(admin.post('/api/v1/bank-accounts', { bankName: 'Nabil Bank', accountNumber: '001', openingBalance: 1_000_000 }))).id;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('import', () => {
    let phone: string;
    let bill: any;
    const importBill = (trade: Record<string, unknown>, extra: Record<string, unknown> = {}) => admin.post('/api/v1/purchases', {
      dateAd: today, isVat: false, vendorName: 'Shenzhen Mobile Co.',
      items: [{ inventoryItemId: phone, description: 'Phone', quantity: 100, unitPrice: 20 }, { description: 'Cable', quantity: 50, unitPrice: 4 }],
      trade, ...extra,
    });

    beforeAll(async () => {
      phone = (await ok(admin.post('/api/v1/inventory', { itemName: 'Phone', quantity: 0, unitPurchasePrice: 0, lowStockThreshold: 0 }))).id;
    });

    it('prices in USD become NPR at the rate; duty and costs are the landed cost of the stock', async () => {
      const [cash, purchases, vatIn, ap, bank] = await Promise.all(['Cash in Hand', 'Purchase Expenses', 'VAT Receivable', 'Accounts Payable', BANK].map(balance));
      bill = await ok(importBill({
        currency: 'usd', exchangeRate: 133.5, rateType: 'FLOATING', priceTerms: 'FOB',
        charges: [
          { kind: 'FREIGHT', amount: 15_000, paymentMethod: 'BANK_TRANSFER', bankAccountId: bankId },
          { kind: 'INSURANCE', amount: 2_500, paymentMethod: 'CASH' },
          { kind: 'CLEARING', label: 'Agent: Birgunj Clearing', amount: 6_000, paymentMethod: 'CASH' },
        ],
      }, { customs: { duty: 29_370, vat: 40_000, declarationNumber: 'PP-77', paymentMethod: 'BANK_TRANSFER', bankAccountId: bankId } }));
      expect(bill).toMatchObject({ isImport: true, currency: 'USD', rateType: 'FLOATING', priceTerms: 'FOB', totalAmount: '293700', vatAmount: '0' });
      expect(Number(bill.foreignTotal)).toBe(2200);
      const p = bill.items.find((i: any) => i.description === 'Phone');
      expect([Number(p.unitPrice), Number(p.foreignUnitPrice), Number(p.lineTotal), Number(p.landedUnitCost)]).toEqual([2670, 20, 267000, 3150.64]);
      expect(Number(bill.items.find((i: any) => i.description === 'Cable').landedUnitCost)).toBe(630.13);
      // The stock is valued at the landed cost.
      expect(Number((await ok(admin.get(`/api/v1/inventory/${phone}`))).unitPurchasePrice)).toBe(3150.64);
      // Supplier is owed only their invoice; the rest was paid to others.
      expect(await balance('Accounts Payable')).toBe(ap + 293_700);
      expect(await balance('Purchase Expenses')).toBe(purchases + 293_700 + 29_370 + 23_500);
      expect(await balance('VAT Receivable')).toBe(vatIn + 40_000);
      expect(await balance('Cash in Hand')).toBe(cash - 8_500);
      expect(await balance(BANK)).toBe(bank - 15_000 - 69_370);
      const full = await ok(admin.get(`/api/v1/purchases/${bill.id}`));
      expect(full.tradeCharges.map((c: any) => [c.kind, Number(c.amount)])).toEqual([['FREIGHT', 15000], ['INSURANCE', 2500], ['CLEARING', 6000]]);
    });

    it('floating rate: paying USD at a dearer rate books an exchange loss, a cheaper one a gain', async () => {
      const [ap, bank] = await Promise.all(['Accounts Payable', BANK].map(balance));
      const p1 = await ok(admin.post(`/api/v1/purchases/${bill.id}/payment`, { paymentMethod: 'BANK_TRANSFER', bankAccountId: bankId, dateAd: today, foreignAmount: 1000, exchangeRate: 135 }));
      expect([Number(p1.amount), Number(p1.forexDiff), Number(p1.foreignAmount)]).toEqual([133_500, 1_500, 1000]);
      expect(await balance('Foreign Exchange Loss')).toBe(1_500);
      expect(await balance('Accounts Payable')).toBe(ap - 133_500);
      expect(await balance(BANK)).toBe(bank - 135_000);
      // The rest (USD 1,200) at 132: clears what is left exactly, gain 1,800.
      const p2 = await ok(admin.post(`/api/v1/purchases/${bill.id}/payment`, { paymentMethod: 'BANK_TRANSFER', bankAccountId: bankId, dateAd: today, foreignAmount: 1200, exchangeRate: 132 }));
      expect([Number(p2.amount), Number(p2.forexDiff)]).toEqual([160_200, -1_800]);
      expect(await balance('Foreign Exchange Gain')).toBe(1_800);
      expect(await balance(BANK)).toBe(bank - 135_000 - 158_400);
      expect((await ok(admin.get(`/api/v1/purchases/${bill.id}`))).status).toBe('COMPLETED');
      const [status, message] = await fail(admin.post(`/api/v1/purchases/${bill.id}/payment`, { paymentMethod: 'CASH', dateAd: today, foreignAmount: 1, exchangeRate: 132 }));
      expect([status, message]).toEqual([400, 'This bill is already fully paid']);
    });

    it('fixed (agreed) rate: paid in NPR at that rate — paying in USD at another rate is refused', async () => {
      const fixed = await ok(importBill({ currency: 'USD', exchangeRate: 133.5, rateType: 'FIXED', priceTerms: 'CIF' }));
      const [status, message] = await fail(admin.post(`/api/v1/purchases/${fixed.id}/payment`, { paymentMethod: 'CASH', dateAd: today, foreignAmount: 100, exchangeRate: 140 }));
      expect([status, message]).toEqual([400, 'This bill is not at a floating exchange rate — pay it in NPR']);
      const p = await ok(admin.post(`/api/v1/purchases/${fixed.id}/payment`, { paymentMethod: 'CASH', dateAd: today, amount: 1000 }));
      expect([Number(p.amount), Number(p.forexDiff)]).toEqual([1000, 0]);
    });

    it('an import has no supplier VAT or TDS, and bad details are refused', async () => {
      expect((await fail(importBill({ currency: 'USD', exchangeRate: 133 }, { isVat: true })))[0]).toBe(400);
      expect((await fail(importBill({ currency: 'USD', exchangeRate: 133 }, { tdsRate: 1.5 })))[0]).toBe(400);
      expect(await fail(importBill({ currency: 'US', exchangeRate: 133 }))).toEqual([400, 'Currency must be a 3-letter code (e.g. USD, INR, CNY)']);
      expect((await fail(importBill({ currency: 'USD', exchangeRate: 0 })))[0]).toBe(400);
      expect((await fail(importBill({ currency: 'USD', exchangeRate: 133, charges: [{ kind: 'FREIGHT', amount: -1, paymentMethod: 'CASH' }] })))[0]).toBe(400);
    });

    it('cancelling an unpaid import takes the costs back out of the ledger', async () => {
      const cash = await balance('Cash in Hand');
      const b = await ok(importBill({ currency: 'NPR', charges: [{ kind: 'TRANSPORT', amount: 3_000, paymentMethod: 'CASH' }] }));
      expect([Number(b.exchangeRate), b.rateType, Number(b.totalAmount)]).toEqual([1, 'FIXED', 2200]);
      expect(await balance('Cash in Hand')).toBe(cash - 3_000);
      await ok(admin.post(`/api/v1/purchases/${b.id}/cancel`, { reason: 'Wrong currency' }));
      expect(await balance('Cash in Hand')).toBe(cash);
    });
  });

  describe('export', () => {
    let inv: any;
    const exportSale = (trade: Record<string, unknown>, extra: Record<string, unknown> = {}) => admin.post('/api/v1/sales', {
      dateAd: today, isVat: false, clientName: 'Denver Tea Imports', items: [{ description: 'Orthodox tea (kg)', quantity: 10, unitPrice: 50 }], trade, ...extra,
    });

    it('zero-rated, in USD; the VAT register shows it as an export; costs we paid are export expenses', async () => {
      const cash = await balance('Cash in Hand');
      inv = await ok(exportSale({
        currency: 'USD', exchangeRate: 133, rateType: 'FLOATING', priceTerms: 'CIF', country: 'USA', declarationNumber: 'EX-2083-9', declarationDate: today,
        charges: [{ kind: 'FREIGHT', amount: 5_000, paymentMethod: 'CASH' }],
      }));
      expect(inv).toMatchObject({ isExport: true, currency: 'USD', totalAmount: '66500', vatAmount: '0', exportCountry: 'USA', exportDeclarationNumber: 'EX-2083-9' });
      expect(await balance('Export Expenses')).toBe(5_000);
      expect(await balance('Cash in Hand')).toBe(cash - 5_000);
      const vat = await ok(admin.get('/api/v1/reports/vat-register', { from: today, to: today }));
      expect(vat.sales.find((r: any) => r.number === inv.invoiceNumber)).toMatchObject({ export: 66500, exempt: 0, taxable: 0, vat: 0, exportCountry: 'USA' });
      expect(vat.salesTotals.export).toBe(66500);
    });

    it('received at a better rate: exchange gain; a cancelled cheque takes it all back', async () => {
      const gain = await balance('Foreign Exchange Gain');
      const p = await ok(admin.post(`/api/v1/sales/${inv.id}/payment`, { paymentMethod: 'CHEQUE', referenceNumber: 'C-9', dateAd: today, foreignAmount: 500, exchangeRate: 134 }));
      expect([Number(p.amount), Number(p.forexDiff)]).toEqual([66_500, 500]);
      expect(await balance('Foreign Exchange Gain')).toBe(gain + 500);
      expect(await balance('Cheques in Hand')).toBe(67_000);
      const cheque = await ctx.prisma.cheque.findFirstOrThrow({ where: { companyId, paymentId: p.id } });
      expect(Number(cheque.amount)).toBe(67_000);
      await ok(admin.patch(`/api/v1/cheques/${cheque.id}/status`, { status: 'CANCELLED' }));
      expect(await balance('Foreign Exchange Gain')).toBe(gain);
      expect(await balance('Cheques in Hand')).toBe(0);
      expect((await ok(admin.get(`/api/v1/sales/${inv.id}`))).status).toBe('PENDING');
    });

    it('an export with VAT or TDS is refused', async () => {
      expect((await fail(exportSale({ currency: 'USD', exchangeRate: 133 }, { isVat: true })))[0]).toBe(400);
      expect((await fail(exportSale({ currency: 'USD', exchangeRate: 133 }, { tdsRate: 1.5 })))[0]).toBe(400);
    });
  });
});
