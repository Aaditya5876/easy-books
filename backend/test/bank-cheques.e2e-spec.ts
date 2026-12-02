import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { ledgerTotals } from './helpers/school';

// Bank accounts carry their own ledger balance (opening balance + everything
// through them), payments say which bank, and cheques are tracked until they
// clear: in hand / issued → cleared moves the bank; bounced puts the bill back.
describe('Bank accounts and cheques', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let nabil: string;
  let nic: string;
  const today = nepalToday();
  const plus = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  const bal = async (name: string) => Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);
  const bank = async (id: string) => Number((await admin.get(`/api/v1/bank-accounts/${id}`)).body.currentBalance);
  const balanced = async () => {
    const t = await ledgerTotals(admin);
    expect(t.debit).toBeCloseTo(t.credit, 2);
  };
  const bill = (kind: 'purchases' | 'sales', party: string, amount: number, extra: object = {}) =>
    admin.post(`/api/v1/${kind}`, { dateAd: today, isVat: false, [kind === 'sales' ? 'clientName' : 'vendorName']: party, items: [{ description: 'Rice', quantity: 1, unitPrice: amount }], ...extra });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('bank accounts', () => {
    it('opening balance goes into the books as the bank’s own account', async () => {
      const res = await admin.post('/api/v1/bank-accounts', { bankName: 'Nabil Bank', accountNumber: '001', openingBalance: 50000 });
      expect(res.status).toBe(201);
      nabil = res.body.id;
      expect(Number(res.body.currentBalance)).toBe(50000);
      expect(await bal('Nabil Bank (001)')).toBe(50000);
      expect(await bal('Opening Balance Equity')).toBe(50000);
      await balanced();
    });

    it('with one bank, a bank payment uses it without asking', async () => {
      const po = (await bill('purchases', 'Himal Traders', 10000)).body;
      expect((await admin.post(`/api/v1/purchases/${po.id}/payment`, { amount: 4000, paymentMethod: 'BANK_TRANSFER', dateAd: today })).status).toBe(201);
      expect(await bank(nabil)).toBe(46000);
      expect(await bal('Bank Account')).toBe(0);
    });

    it('with two banks the user has to choose; the chosen bank moves', async () => {
      nic = (await admin.post('/api/v1/bank-accounts', { bankName: 'NIC Asia', accountNumber: '777', currentBalance: 0 })).body.id;
      const po = (await bill('purchases', 'Himal Traders', 3000)).body;
      const none = await admin.post(`/api/v1/purchases/${po.id}/payment`, { amount: 1000, paymentMethod: 'BANK_TRANSFER', dateAd: today });
      expect([none.status, none.body.message]).toEqual([400, 'Choose which bank account']);
      expect((await admin.post(`/api/v1/purchases/${po.id}/payment`, { amount: 1000, paymentMethod: 'BANK_TRANSFER', dateAd: today, bankAccountId: nic })).status).toBe(201);
      expect(await bank(nic)).toBe(-1000);
      expect(await bank(nabil)).toBe(46000);
      // Paid now on a new sale, into NIC.
      const s = await bill('sales', 'Ram Kirana', 2500, { payment: { type: 'FULL', paymentMethod: 'QR', bankAccountId: nic } });
      expect(s.status).toBe(201);
      expect(await bank(nic)).toBe(1500);
      await balanced();
    });

    it('the Dashboard shows the same balances as the ledger', async () => {
      const dash = (await admin.get('/api/v1/dashboard/overview')).body;
      expect(dash.bank.total).toBe(47500);
      expect(dash.bank.accounts.map((b: any) => [b.bankName, b.currentBalance]).sort()).toEqual([['NIC Asia', 1500], ['Nabil Bank', 46000]]);
    });

    it('editing the opening balance replaces it; renaming renames its ledger account', async () => {
      await admin.put(`/api/v1/bank-accounts/${nabil}`, { openingBalance: 60000, bankName: 'Nabil' });
      expect(await bank(nabil)).toBe(56000);
      expect(await bal('Nabil (001)')).toBe(56000);
      await balanced();
    });

    it('a bank money went through can’t be deleted; an unused one can', async () => {
      const del = await admin.del(`/api/v1/bank-accounts/${nabil}`);
      expect([del.status, del.body.message]).toEqual([400, "Can't delete Nabil: money has gone through it. You can still edit its details."]);
      const spare = (await admin.post('/api/v1/bank-accounts', { bankName: 'Spare', accountNumber: '9', openingBalance: 100 })).body.id;
      expect((await admin.del(`/api/v1/bank-accounts/${spare}`)).status).toBe(200);
      expect(await bal('Opening Balance Equity')).toBe(60000);
    });
  });

  describe('cheques from a customer', () => {
    let saleId: string;
    let chequeId: string;

    it('receiving a cheque settles the bill but the money sits in Cheques in Hand', async () => {
      saleId = (await bill('sales', 'Sita Store', 5000)).body.id;
      const farOff = await admin.post(`/api/v1/sales/${saleId}/payment`, { amount: 5000, paymentMethod: 'CHEQUE', dateAd: today, referenceNumber: 'X', chequeDate: '2099-01-15' });
      expect([farOff.status, farOff.body.message]).toEqual([400, 'Cheque date must be within a year of the payment date']);
      const noNumber = await admin.post(`/api/v1/sales/${saleId}/payment`, { amount: 5000, paymentMethod: 'CHEQUE', dateAd: today });
      expect([noNumber.status, noNumber.body.message]).toEqual([400, 'Cheque number is required']);
      const res = await admin.post(`/api/v1/sales/${saleId}/payment`, { amount: 5000, paymentMethod: 'CHEQUE', dateAd: today, referenceNumber: 'CHQ-501', chequeDate: plus(30) });
      expect([res.status, res.body.message]).toEqual([201, undefined]);
      expect((await admin.get(`/api/v1/sales/${saleId}`)).body.status).toBe('COMPLETED');
      expect(await bal('Cheques in Hand')).toBe(5000);
      const list = (await admin.get('/api/v1/cheques', { isReceivable: 'true' })).body;
      expect(list).toHaveLength(1);
      chequeId = list[0].id;
      expect(list[0]).toMatchObject({ chequeNumber: 'CHQ-501', partyName: 'Sita Store', status: 'ISSUED', referenceType: 'SALES_ORDER', referenceId: saleId });
      const dash = (await admin.get('/api/v1/dashboard/overview')).body;
      expect(dash.cheques.receivable[0]).toMatchObject({ chequeNumber: 'CHQ-501', isPostDated: true });
    });

    it('before the date on the cheque it can only be returned, not deposited / cleared / bounced', async () => {
      for (const status of ['DEPOSITED', 'CLEARED']) {
        const res = await admin.patch(`/api/v1/cheques/${chequeId}/status`, { status, bankAccountId: nic });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/is dated .*can't be deposited, cleared or bounced yet/);
      }
      expect(await bal('Cheques in Hand')).toBe(5000);
    });

    it('deposit into a bank (once its date comes), then cleared: the money is in that bank', async () => {
      await ctx.prisma.cheque.update({ where: { id: chequeId }, data: { dateAd: new Date(`${today}T00:00:00Z`) } }); // the day has come
      expect((await admin.patch(`/api/v1/cheques/${chequeId}/status`, { status: 'DEPOSITED', bankAccountId: nic })).status).toBe(200);
      const before = await bank(nic);
      const res = await admin.patch(`/api/v1/cheques/${chequeId}/status`, { status: 'CLEARED' });
      expect([res.status, res.body.status]).toEqual([200, 'CLEARED']);
      expect(await bank(nic)).toBe(before + 5000);
      expect(await bal('Cheques in Hand')).toBe(0);
      expect((await admin.patch(`/api/v1/cheques/${chequeId}/status`, { status: 'BOUNCED' })).status).toBe(400);
      await balanced();
    });

    it('a bounced cheque: the bill is owed again, and the ledger shows it coming in and going back out', async () => {
      const s = (await bill('sales', 'Gita Traders', 3000)).body.id;
      await admin.post(`/api/v1/sales/${s}/payment`, { amount: 3000, paymentMethod: 'CHEQUE', dateAd: today, referenceNumber: 'CHQ-9' });
      const c = (await admin.get('/api/v1/cheques')).body.find((x: any) => x.chequeNumber === 'CHQ-9');
      const ar = await bal('Accounts Receivable');
      // Only the bank bounces a cheque — it has to be deposited first.
      const early = await admin.patch(`/api/v1/cheques/${c.id}/status`, { status: 'BOUNCED' });
      expect([early.status, early.body.message]).toEqual([400, 'Deposit the cheque first — it bounces when the bank refuses it. If the customer took it back, cancel it.']);
      expect((await admin.patch(`/api/v1/cheques/${c.id}/status`, { status: 'DEPOSITED', bankAccountId: nic })).status).toBe(200);
      const res = await admin.patch(`/api/v1/cheques/${c.id}/status`, { status: 'BOUNCED' });
      expect([res.status, res.body.status]).toEqual([200, 'BOUNCED']);
      const after = (await admin.get(`/api/v1/sales/${s}`)).body;
      expect([Number(after.paidAmount), after.status, after.payments.length]).toEqual([0, 'PENDING', 1]);
      expect(after.payments[0].voidedAt).toBeTruthy();
      expect(await bal('Accounts Receivable')).toBe(ar + 3000);
      expect(await bal('Cheques in Hand')).toBe(0);
      // Both entries stay: received (Dr Cheques in Hand) and bounced (Cr Cheques in Hand).
      const payId = after.payments[0].id;
      const rows = await ctx.prisma.ledgerEntry.findMany({ where: { companyId, referenceId: payId }, include: { account: true } });
      const side = (rt: string, name: string) => rows.filter((r) => r.referenceType === rt && r.account.accountName === name).map((r) => [Number(r.debit), Number(r.credit)]);
      expect(side('PAYMENT', 'Cheques in Hand')).toEqual([[3000, 0]]);
      expect(side('PAYMENT_VOID', 'Cheques in Hand')).toEqual([[0, 3000]]);
      expect(side('PAYMENT_VOID', 'Accounts Receivable')).toEqual([[3000, 0]]);
      // The bill's voucher shows the reversal under the payment.
      const v = (await admin.get('/api/v1/ledger/vouchers/detail', { refType: 'SALES_ORDER', refId: s })).body;
      expect(v.payments[0].voided).toMatchObject({ reason: 'BOUNCED' });
      expect(v.payments[0].voided.lines).toHaveLength(2);
      // The customer's statement: bill, payment, cheque bounced — owes the bill again.
      const clientId = (await ctx.prisma.salesOrder.findUniqueOrThrow({ where: { id: s } })).clientId!;
      const st = (await admin.get(`/api/v1/clients/${clientId}/statement`)).body;
      expect(st.lines.map((l: any) => [l.type, l.balance])).toEqual([['BILL', 3000], ['PAYMENT', 0], ['VOID', 3000]]);
      expect(st.lines[2].description).toBe('Cheque #CHQ-9 bounced — payment undone');
      // A bill's bounced cheque is finished: a new payment is recorded instead.
      expect((await admin.patch(`/api/v1/cheques/${c.id}/status`, { status: 'DEPOSITED', bankAccountId: nic })).status).toBe(400);
      await balanced();
    });

    it('returned to the customer before its date: allowed, and reversed the same way', async () => {
      const s = (await bill('sales', 'Gita Traders', 900)).body.id;
      await admin.post(`/api/v1/sales/${s}/payment`, { amount: 900, paymentMethod: 'CHEQUE', dateAd: today, referenceNumber: 'CHQ-10', chequeDate: plus(5) });
      const c = (await admin.get('/api/v1/cheques')).body.find((x: any) => x.chequeNumber === 'CHQ-10');
      expect((await admin.patch(`/api/v1/cheques/${c.id}/status`, { status: 'CANCELLED' })).status).toBe(200);
      const after = (await admin.get(`/api/v1/sales/${s}`)).body;
      expect([after.status, after.payments[0].cheque.status]).toEqual(['PENDING', 'CANCELLED']);
      expect(await bal('Cheques in Hand')).toBe(0);
      await balanced();
    });
  });

  describe('our cheques to a vendor', () => {
    it('issued: bill paid, bank unchanged until it clears; clearing takes it from the bank it is drawn on', async () => {
      const po = (await bill('purchases', 'Sagar Suppliers', 8000)).body.id;
      const res = await admin.post(`/api/v1/purchases/${po}/payment`, { amount: 8000, paymentMethod: 'CHEQUE', dateAd: today, referenceNumber: '000123', bankAccountId: nabil });
      expect(res.status).toBe(201);
      const nabilBefore = await bank(nabil);
      expect(await bal('Cheques Issued (not cleared)')).toBe(8000);
      expect((await admin.get(`/api/v1/purchases/${po}`)).body.status).toBe('COMPLETED');
      const c = (await admin.get('/api/v1/cheques', { isReceivable: 'false' })).body[0];
      expect(c.bankAccount.bankName).toBe('Nabil');
      expect((await admin.patch(`/api/v1/cheques/${c.id}/status`, { status: 'DEPOSITED' })).status).toBe(400);
      expect((await admin.patch(`/api/v1/cheques/${c.id}/status`, { status: 'CLEARED' })).status).toBe(200);
      expect(await bank(nabil)).toBe(nabilBefore - 8000);
      expect(await bal('Cheques Issued (not cleared)')).toBe(0);
      await balanced();
    });

    it('cancelled before the vendor cashed it: we owe the vendor again', async () => {
      const po = (await bill('purchases', 'Sagar Suppliers', 1200)).body.id;
      await admin.post(`/api/v1/purchases/${po}/payment`, { amount: 1200, paymentMethod: 'CHEQUE', dateAd: today, referenceNumber: '000124', bankAccountId: nabil });
      const c = (await admin.get('/api/v1/cheques', { isReceivable: 'false' })).body.find((x: any) => x.chequeNumber === '000124');
      expect((await admin.patch(`/api/v1/cheques/${c.id}/status`, { status: 'CANCELLED' })).status).toBe(200);
      expect((await admin.get(`/api/v1/purchases/${po}`)).body.status).toBe('PENDING');
      await balanced();
    });
  });

  describe('transactions', () => {
    it('a bank expense goes through the chosen bank; a transfer moves cash into it', async () => {
      const before = await bank(nic);
      expect((await admin.post('/api/v1/transactions', { dateAd: today, type: 'BANK', category: 'EXPENSE', amount: 500, description: 'Bank charges', bankAccountId: nic })).status).toBe(201);
      expect((await admin.post('/api/v1/transactions', { dateAd: today, type: 'BANK', category: 'TRANSFER', amount: 2000, description: 'Cash deposit', bankAccountId: nic })).status).toBe(201);
      expect(await bank(nic)).toBe(before - 500 + 2000);
    });

    it('a cheque transaction is on the Cheques page; clearing it there completes it', async () => {
      const t = (await admin.post('/api/v1/transactions', { dateAd: today, type: 'CHEQUE', category: 'INCOME', amount: 700, status: 'PENDING', partyName: 'Hari', chequeNumber: 'CQ-1', bankAccountId: nic, description: 'Advance' })).body;
      const c = (await admin.get('/api/v1/cheques')).body.find((x: any) => x.chequeNumber === 'CQ-1');
      expect(c).toMatchObject({ referenceType: 'TRANSACTION', referenceId: t.id, isReceivable: true, status: 'ISSUED' });
      const before = await bank(nic);
      expect((await admin.patch(`/api/v1/cheques/${c.id}/status`, { status: 'CLEARED' })).status).toBe(200);
      expect((await ctx.prisma.transaction.findUnique({ where: { id: t.id } }))!.status).toBe('COMPLETED');
      expect(await bank(nic)).toBe(before + 700);
      await balanced();
    });

    it('a cheque can not be made on its own any more', async () => {
      const res = await admin.post('/api/v1/cheques', { chequeNumber: '1', partyName: 'X', amount: 1, dateAd: today, isReceivable: true });
      expect(res.status).toBe(400);
    });
  });
});
