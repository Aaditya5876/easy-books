import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { ledgerTotals } from './helpers/school';
import { adToBs } from '@easy-books/shared';

// TDS on bills (kept back when a bill is paid, on the amount before VAT),
// TDS a customer keeps back from us, customs on imports, the monthly TDS /
// e-TDS report and depositing what was withheld. Every number by hand.
describe('TDS, customs and the e-TDS report', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const month = adToBs(new Date(today)).slice(0, 7);

  const balanceOf = async (accountName: string) =>
    Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName } }))?.currentBalance ?? 0);
  const balanced = async () => {
    const t = await ledgerTotals(admin);
    expect(t.debit).toBeCloseTo(t.credit, 2);
  };
  const line = (amount: number) => [{ description: 'Consulting', quantity: 1, unitPrice: amount }];
  const purchase = (body: object) => admin.post('/api/v1/purchases', { dateAd: today, isVat: true, vendorName: 'Ram Consultancy', vendorPanVat: '301234567', items: line(10_000), ...body });
  const pay = (id: string, amount: number, method = 'CASH') => admin.post(`/api/v1/purchases/${id}/payment`, { amount, paymentMethod: method, dateAd: today });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'TDS Traders', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('purchase bill with TDS 1.5%', () => {
    let billId: string;

    it('the bill is the full 11,300 owed; nothing is withheld until it is paid', async () => {
      const res = await purchase({ tdsRate: 1.5 });
      expect([res.status, res.body.message]).toEqual([201, undefined]);
      billId = res.body.id;
      expect(res.body).toMatchObject({ totalAmount: '11300', vatAmount: '1300', tdsRate: '1.5', tdsAmount: '150', status: 'PENDING' });
      expect(await balanceOf('Accounts Payable')).toBe(11_300);
      expect(await balanceOf('TDS Payable')).toBe(0);
    });

    it('paying the full 11,300 in cash is refused — the vendor is owed 11,150', async () => {
      const res = await pay(billId, 11_300);
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/11150/);
    });

    it('paying 11,150 settles the bill: cash −11,150, TDS Payable 150, nothing owed', async () => {
      const res = await pay(billId, 11_150);
      expect(res.status).toBe(201);
      expect(Number(res.body.amount)).toBe(11_150);
      expect(Number(res.body.tdsAmount)).toBe(150);
      const bill = await ctx.prisma.purchaseOrder.findUnique({ where: { id: billId } });
      expect([Number(bill!.paidAmount), Number(bill!.tdsWithheld), bill!.status]).toEqual([11_300, 150, 'COMPLETED']);
      expect(await balanceOf('Cash in Hand')).toBe(-11_150);
      expect(await balanceOf('Accounts Payable')).toBe(0);
      expect(await balanceOf('TDS Payable')).toBe(150);
      expect(await balanceOf('VAT Receivable')).toBe(1_300);
      expect(await balanceOf('Purchase Expenses')).toBe(10_000);
      await balanced();
    });

    it("the vendor's statement shows the cash paid and the TDS kept back; nothing is due", async () => {
      const vendorId = (await ctx.prisma.purchaseOrder.findUnique({ where: { id: billId } }))!.vendorId!;
      const st = (await admin.get(`/api/v1/vendors/${vendorId}/statement`)).body;
      expect(st.lines.map((l: any) => [l.type, l.debit, l.credit, l.balance])).toEqual([
        ['BILL', 0, 11_300, 11_300],
        ['PAYMENT', 11_150, 0, 150],
        ['TDS', 150, 0, 0],
      ]);
      expect(st.closingBalance).toBe(0);
    });
  });

  it('part payments: TDS is withheld in proportion, and adds up to exactly 150', async () => {
    const id = (await purchase({ tdsRate: 1.5 })).body.id;
    expect(Number((await pay(id, 5_000)).body.tdsAmount)).toBe(67.26);
    let bill = await ctx.prisma.purchaseOrder.findUnique({ where: { id } });
    expect([Number(bill!.paidAmount), bill!.status]).toEqual([5_067.26, 'PARTIALLY_PAID']);
    expect(Number((await pay(id, 6_150, 'BANK_TRANSFER')).body.tdsAmount)).toBe(82.74);
    bill = await ctx.prisma.purchaseOrder.findUnique({ where: { id } });
    expect([Number(bill!.paidAmount), Number(bill!.tdsWithheld), bill!.status]).toEqual([11_300, 150, 'COMPLETED']);
    expect(await balanceOf('TDS Payable')).toBe(300);
    await balanced();
  });

  it('paid on the spot (15%, PAN-only service, no VAT): cash 17,000 out, TDS 3,000 owed', async () => {
    const res = await purchase({ isVat: false, vendorName: 'Shyam Design', vendorPanVat: '609876543', items: line(20_000), tdsRate: 15, payment: { type: 'FULL', paymentMethod: 'CASH' } });
    expect([res.status, res.body.message]).toEqual([201, undefined]);
    expect(res.body.status).toBe('COMPLETED');
    expect(res.body.payments.map((p: any) => [Number(p.amount), Number(p.tdsAmount)])).toEqual([[17_000, 3_000]]);
    expect(await balanceOf('TDS Payable')).toBe(3_300);
    await balanced();
  });

  it('a part paid on the spot cannot be more than the net amount', async () => {
    const res = await purchase({ tdsRate: 1.5, payment: { type: 'PARTIAL', amount: 11_200, paymentMethod: 'CASH' } });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/11150/);
  });

  it('bad TDS rates are refused', async () => {
    for (const tdsRate of [-1, 51, 'abc']) {
      const res = await purchase({ tdsRate });
      expect([tdsRate, res.status]).toEqual([tdsRate, 400]);
      expect(res.body.message).toMatch(/TDS rate/);
    }
  });

  it('a bill without TDS works exactly as before', async () => {
    const id = (await purchase({})).body.id;
    const res = await pay(id, 11_300);
    expect(res.status).toBe(201);
    expect(Number(res.body.tdsAmount)).toBe(0);
    expect(await balanceOf('TDS Payable')).toBe(3_300);
  });

  describe('sale where the customer keeps back TDS', () => {
    it('receiving 11,150: cash +11,150, TDS Receivable 150 (tax already paid for us), nothing owed', async () => {
      const sale = await admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Big Hotel', items: line(10_000), tdsRate: 1.5 });
      expect([sale.status, sale.body.message]).toEqual([201, undefined]);
      expect(await balanceOf('Accounts Receivable')).toBe(11_300);
      expect((await admin.post(`/api/v1/sales/${sale.body.id}/payment`, { amount: 11_300, paymentMethod: 'CASH', dateAd: today })).status).toBe(400);
      const res = await admin.post(`/api/v1/sales/${sale.body.id}/payment`, { amount: 11_150, paymentMethod: 'BANK_TRANSFER', dateAd: today });
      expect(res.status).toBe(201);
      expect(Number(res.body.tdsAmount)).toBe(150);
      expect(await balanceOf('Accounts Receivable')).toBe(0);
      expect(await balanceOf('TDS Receivable')).toBe(150);
      expect((await ctx.prisma.salesOrder.findUnique({ where: { id: sale.body.id } }))!.status).toBe('COMPLETED');
      await balanced();
    });
  });

  describe('customs on an import', () => {
    let importId: string;
    const bankBefore = async () => balanceOf('Bank Account');

    it('duty goes into the cost, customs VAT is claimable, both paid to customs — the foreign supplier is owed only the bill', async () => {
      const bank = await bankBefore();
      const res = await purchase({
        isVat: false, vendorName: 'Shenzhen Parts Ltd', vendorPanVat: undefined, items: line(100_000),
        customs: { duty: 15_000, vat: 14_950, declarationNumber: 'PP-2083-123', paymentMethod: 'BANK_TRANSFER' },
      });
      expect([res.status, res.body.message]).toEqual([201, undefined]);
      importId = res.body.id;
      expect(res.body).toMatchObject({ totalAmount: '100000', customsDuty: '15000', customsVat: '14950', customsDeclarationNumber: 'PP-2083-123' });
      expect(await balanceOf('Purchase Expenses')).toBe(10_000 + 10_000 + 20_000 + 10_000 + 100_000 + 15_000);
      expect(await balanceOf('VAT Receivable')).toBe(1_300 * 3 + 14_950);
      expect(await balanceOf('Bank Account')).toBe(bank - 29_950);
      await balanced();
    });

    it('cancelling the unpaid import takes the customs entries back out too', async () => {
      const bank = await bankBefore();
      expect((await admin.post(`/api/v1/purchases/${importId}/cancel`, { reason: 'Entered twice' })).status).toBe(201);
      expect(await balanceOf('Bank Account')).toBe(bank + 29_950);
      expect(await balanceOf('VAT Receivable')).toBe(1_300 * 3);
      await balanced();
    });

    it('bad customs amounts are refused', async () => {
      const res = await purchase({ customs: { duty: -5, vat: 0, paymentMethod: 'CASH' } });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/Customs/);
    });
  });

  describe('monthly TDS report (for e-TDS) and deposits', () => {
    beforeAll(async () => {
      const emp = (await admin.post('/api/v1/employees', { name: 'Hari Accountant', basicSalary: 150_000, panNumber: '111222333' })).body.id;
      expect((await admin.post('/api/v1/payroll/process', { month })).status).toBe(201);
      expect(emp).toBeTruthy();
    });

    it('lists every TDS kept back this month with PAN, the salary tax, and the due date', async () => {
      const res = await admin.get('/api/v1/tds/report', { month });
      expect(res.status).toBe(200);
      const r = res.body;
      expect(r.month).toBe(month);
      expect(r.dueDateBs).toMatch(/-25$/);
      expect(r.withheld.map((w: any) => [w.partyName, w.panVat, w.rate, w.taxableAmount, w.tds])).toEqual(expect.arrayContaining([
        ['Ram Consultancy', '301234567', 1.5, 10_000, 150],
        ['Ram Consultancy', '301234567', 1.5, 4_484, 67.26],
        ['Ram Consultancy', '301234567', 1.5, 5_516, 82.74],
        ['Shyam Design', '609876543', 15, 20_000, 3_000],
      ]));
      expect(r.withheld).toHaveLength(4);
      expect(r.salary).toEqual([expect.objectContaining({ name: 'Hari Accountant', pan: '111222333', tax: 6_833.33 })]);
      expect(r.withheldFromUs).toEqual([expect.objectContaining({ partyName: 'Big Hotel', tds: 150 })]);
      expect(r.totals).toEqual({ tds: 3_300, salaryTax: 6_833.33, withheldFromUs: 150 });
      expect(r.payable).toEqual({ tds: 3_300, salaryTax: 6_833.33 });
    });

    it('depositing TDS with IRD clears TDS Payable; more than is owed is refused', async () => {
      const over = await admin.post('/api/v1/tds/deposit', { kind: 'TDS', amount: 3_301, paymentMethod: 'BANK_TRANSFER', dateAd: today });
      expect(over.status).toBe(400);
      expect(over.body.message).toMatch(/3300/);
      const bank = await balanceOf('Bank Account');
      const ok = await admin.post('/api/v1/tds/deposit', { kind: 'TDS', amount: 3_300, paymentMethod: 'BANK_TRANSFER', dateAd: today, reference: 'IRD-VOUCHER-1' });
      expect(ok.status).toBe(201);
      expect(await balanceOf('TDS Payable')).toBe(0);
      expect(await balanceOf('Bank Account')).toBe(bank - 3_300);
      const sal = await admin.post('/api/v1/tds/deposit', { kind: 'SALARY_TAX', amount: 6_833.33, paymentMethod: 'CASH', dateAd: today });
      expect(sal.status).toBe(201);
      expect(await balanceOf('Tax Payable')).toBe(0);
      const r = (await admin.get('/api/v1/tds/report', { month })).body;
      expect(r.payable).toEqual({ tds: 0, salaryTax: 0 });
      expect(r.deposits.map((d: any) => [d.kind, d.amount, d.reference])).toEqual(expect.arrayContaining([['TDS', 3_300, 'IRD-VOUCHER-1'], ['SALARY_TAX', 6_833.33, null]]));
      await balanced();
    });

    it('staff cannot see or deposit TDS', async () => {
      const staff = (await loginAs(ctx, companyId, 'STAFF')).api;
      expect((await staff.get('/api/v1/tds/report', { month })).status).toBe(403);
      expect((await staff.post('/api/v1/tds/deposit', { kind: 'TDS', amount: 1, paymentMethod: 'CASH', dateAd: today })).status).toBe(403);
    });
  });
});
