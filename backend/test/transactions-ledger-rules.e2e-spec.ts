import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday, PASSWORD } from './helpers/app';

// Transactions and Ledger: edits keep the books right.
//  T1 a new date moves the entry     T2 kind / payment method locked, head can change
//  T3 pay later: owed on its date, paid on the pay date
//  T4 a cleared cheque's transaction can't be deleted
//  L1 a journal entry's two lines move together   L2 type locked once used
//  L3 opening balance against Opening Balance Equity   L4 clear delete message
//  H  hidden accounts: company admin only, password checked, audit says what happened
describe('Transactions and Ledger rules', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const plus = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const lines = (referenceId: string) => ctx.prisma.ledgerEntry.findMany({
    where: { companyId, referenceId }, include: { account: { select: { accountName: true } } }, orderBy: [{ referenceType: 'asc' }, { debit: 'desc' }],
  }).then((rows) => rows.filter((r) => r.referenceType !== 'TRANSACTION_MEMO').map((r) => ({
    type: r.referenceType, date: day(r.dateAd), account: r.account.accountName, debit: Number(r.debit), credit: Number(r.credit),
  })));
  const account = async (accountName: string, accountType: string, extra: object = {}) =>
    ok(admin.post('/api/v1/ledger/accounts', { accountName, accountType, ...extra }));

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('Transactions', () => {
    it('T1: changing the date moves the ledger entry to the new date', async () => {
      const t = await ok(admin.post('/api/v1/transactions', { dateAd: plus(-10), type: 'CASH', category: 'EXPENSE', amount: 500, description: 'Tea', status: 'COMPLETED' }));
      await ok(admin.put(`/api/v1/transactions/${t.id}`, { dateAd: plus(-3) }));
      expect(await lines(t.id)).toEqual([
        { type: 'TRANSACTION', date: plus(-3), account: 'General Expenses', debit: 500, credit: 0 },
        { type: 'TRANSACTION', date: plus(-3), account: 'Cash in Hand', debit: 0, credit: 500 },
      ]);
      expect((await ctx.prisma.transaction.findUnique({ where: { id: t.id } }))!.dateBs).toBeTruthy();
    });

    it('T2: kind and payment method are locked; the expense account can change and re-posts', async () => {
      const t = await ok(admin.post('/api/v1/transactions', { dateAd: plus(-2), type: 'CASH', category: 'EXPENSE', amount: 300, description: 'Fix', status: 'COMPLETED' }));
      const kind = await admin.put(`/api/v1/transactions/${t.id}`, { category: 'INCOME' });
      expect(kind.status).toBe(400);
      expect(kind.body.message).toMatch(/Delete it and enter it again/);
      expect((await admin.put(`/api/v1/transactions/${t.id}`, { type: 'BANK' })).status).toBe(400);
      const sales = await account('Shop Sales', 'INCOME');
      expect((await admin.put(`/api/v1/transactions/${t.id}`, { debitAccountId: sales.id })).body.message).toMatch(/expense account/);
      const repairs = await account('Repairs', 'EXPENSE');
      await ok(admin.put(`/api/v1/transactions/${t.id}`, { debitAccountId: repairs.id }));
      expect((await lines(t.id)).map((l) => [l.account, l.debit, l.credit])).toEqual([['Repairs', 300, 0], ['Cash in Hand', 0, 300]]);
    });

    it('T3: pay later — expense owed on its date, money leaves cash on the pay date', async () => {
      const t = await ok(admin.post('/api/v1/transactions', { dateAd: plus(-20), type: 'CASH', category: 'EXPENSE', amount: 1000, description: 'Rent', status: 'PENDING' }));
      expect((await admin.put(`/api/v1/transactions/${t.id}`, { status: 'COMPLETED', paidDate: plus(-25) })).body.message).toMatch(/before its own date/);
      expect((await admin.put(`/api/v1/transactions/${t.id}`, { status: 'COMPLETED', paidDate: plus(1) })).body.message).toMatch(/future/);
      await ok(admin.put(`/api/v1/transactions/${t.id}`, { status: 'COMPLETED', paidDate: plus(-5) }));
      expect(await lines(t.id)).toEqual([
        { type: 'TRANSACTION_PAYMENT', date: plus(-5), account: 'Accounts Payable', debit: 1000, credit: 0 },
        { type: 'TRANSACTION_PAYMENT', date: plus(-5), account: 'Cash in Hand', debit: 0, credit: 1000 },
        { type: 'TRANSACTION_PENDING', date: plus(-20), account: 'General Expenses', debit: 1000, credit: 0 },
        { type: 'TRANSACTION_PENDING', date: plus(-20), account: 'Accounts Payable', debit: 0, credit: 1000 },
      ]);
      // Changing the amount later keeps both dates.
      await ok(admin.put(`/api/v1/transactions/${t.id}`, { amount: 1200 }));
      expect((await lines(t.id)).map((l) => [l.type, l.date, l.debit + l.credit])).toEqual([
        ['TRANSACTION_PAYMENT', plus(-5), 1200], ['TRANSACTION_PAYMENT', plus(-5), 1200],
        ['TRANSACTION_PENDING', plus(-20), 1200], ['TRANSACTION_PENDING', plus(-20), 1200],
      ]);
      // Back to unpaid: only the amount owed is left.
      await ok(admin.put(`/api/v1/transactions/${t.id}`, { status: 'PENDING' }));
      expect((await lines(t.id)).map((l) => l.type)).toEqual(['TRANSACTION_PENDING', 'TRANSACTION_PENDING']);
    });

    it('T3: income received later lands in Accounts Receivable until then; no pay date means today', async () => {
      const t = await ok(admin.post('/api/v1/transactions', { dateAd: plus(-4), type: 'BANK', category: 'INCOME', amount: 700, description: 'Commission', status: 'PENDING' }));
      await ok(admin.put(`/api/v1/transactions/${t.id}`, { status: 'COMPLETED' }));
      const pay = (await lines(t.id)).filter((l) => l.type === 'TRANSACTION_PAYMENT');
      expect(pay.map((l) => [l.date, l.account, l.debit, l.credit])).toEqual([[today, 'Bank Account', 700, 0], [today, 'Accounts Receivable', 0, 700]]);
    });

    it('T4: a transaction whose cheque cleared can\'t be deleted; an uncleared one cancels its cheque', async () => {
      const paid = await ok(admin.post('/api/v1/transactions', { dateAd: plus(-3), type: 'CHEQUE', category: 'EXPENSE', amount: 400, description: 'Paint', status: 'COMPLETED', chequeNumber: '111' }));
      const r = await admin.del(`/api/v1/transactions/${paid.id}`);
      expect(r.status).toBe(400);
      expect(r.body.message).toMatch(/Cheque #111 has cleared/);
      expect(await lines(paid.id)).toHaveLength(2);

      const open = await ok(admin.post('/api/v1/transactions', { dateAd: plus(-3), type: 'CHEQUE', category: 'EXPENSE', amount: 250, description: 'Ink', status: 'PENDING', chequeNumber: '112' }));
      await ok(admin.del(`/api/v1/transactions/${open.id}`));
      expect((await ctx.prisma.cheque.findFirst({ where: { companyId, chequeNumber: '112' } }))!.status).toBe('CANCELLED');
      expect(await lines(open.id)).toEqual([]);
    });
  });

  describe('Ledger', () => {
    it('L1: editing a journal entry\'s date moves both lines; entries from elsewhere can\'t be edited here', async () => {
      const office = await account('Office Supplies', 'EXPENSE');
      const cash = (await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: 'Cash in Hand' } }))!;
      const e = await ok(admin.post('/api/v1/ledger/entries', { debitAccountId: office.id, creditAccountId: cash.id, amount: 90, dateAd: plus(-8), description: 'Pens' }));
      await ok(admin.put(`/api/v1/ledger/entries/${e.id}`, { dateAd: plus(-6), description: 'Pens and pads' }));
      const both = await ctx.prisma.ledgerEntry.findMany({ where: { companyId, referenceId: e.referenceId } });
      expect(both.map((x) => [day(x.dateAd), x.description])).toEqual([[plus(-6), 'Pens and pads'], [plus(-6), 'Pens and pads']]);

      const fromTxn = await ctx.prisma.ledgerEntry.findFirst({ where: { companyId, referenceType: 'TRANSACTION' } });
      const r = await admin.put(`/api/v1/ledger/entries/${fromTxn!.id}`, { dateAd: plus(-1) });
      expect(r.status).toBe(400);
      expect(r.body.message).toMatch(/made by transaction/);
      expect((await admin.del(`/api/v1/ledger/entries/${fromTxn!.id}`)).status).toBe(400);

      await ok(admin.del(`/api/v1/ledger/entries/${e.id}`));
      expect(await ctx.prisma.ledgerEntry.count({ where: { companyId, referenceId: e.referenceId } })).toBe(0);
    });

    it('L2: an account\'s type can\'t change once it has entries', async () => {
      const used = await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: 'Repairs' } });
      const r = await admin.put(`/api/v1/ledger/accounts/${used!.id}`, { accountType: 'ASSET' });
      expect(r.status).toBe(400);
      expect(r.body.message).toMatch(/type can't change/);
      const fresh = await account('Spare', 'EXPENSE');
      expect((await ok(admin.put(`/api/v1/ledger/accounts/${fresh.id}`, { accountType: 'ASSET' }))).accountType).toBe('ASSET');
    });

    it('L3: an opening balance is booked against Opening Balance Equity, and the Balance Sheet still balances', async () => {
      const loan = await account('Loan from Hari', 'LIABILITY', { openingBalance: 50000 });
      expect(Number(loan.openingBalance)).toBe(50000); // shown from its entry
      expect(Number((await ctx.prisma.ledgerAccount.findUnique({ where: { id: loan.id } }))!.openingBalance)).toBe(0); // never counted twice
      expect((await lines(loan.id)).map((l) => [l.type, l.account, l.debit, l.credit])).toEqual([
        ['ACCOUNT_OPENING', 'Opening Balance Equity', 50000, 0],
        ['ACCOUNT_OPENING', 'Loan from Hari', 0, 50000],
      ]);
      const safe = await account('Safe', 'ASSET');
      await ok(admin.put(`/api/v1/ledger/accounts/${safe.id}`, { openingBalance: 8000 }));
      await ok(admin.put(`/api/v1/ledger/accounts/${safe.id}`, { openingBalance: 6000 }));
      expect((await lines(safe.id)).map((l) => [l.account, l.debit, l.credit])).toEqual([['Safe', 6000, 0], ['Opening Balance Equity', 0, 6000]]);
      expect((await admin.put(`/api/v1/ledger/accounts/${(await account('Gifts', 'EXPENSE')).id}`, { openingBalance: 100 })).body.message).toMatch(/start at zero/);

      const bs = await ok(admin.get('/api/v1/reports/balance-sheet'));
      expect(bs.balanced).toBe(true);
      const tb = await ok(admin.get('/api/v1/reports/trial-balance'));
      expect(tb.balanced).toBe(true);
    });

    it('L4: an account with entries can\'t be deleted, with a clear message; an unused one can', async () => {
      const used = await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: 'Repairs' } });
      const r = await admin.del(`/api/v1/ledger/accounts/${used!.id}`);
      expect(r.status).toBe(400);
      expect(r.body.message).toMatch(/"Repairs" has \d+ entries, so it can't be deleted/);
      const safe = await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: 'Safe' } });
      await ok(admin.del(`/api/v1/ledger/accounts/${safe!.id}`)); // only its own opening balance
      expect(await ctx.prisma.ledgerEntry.count({ where: { companyId, referenceType: 'ACCOUNT_OPENING', referenceId: safe!.id } })).toBe(0);
    });
  });

  describe('Hidden accounts', () => {
    let secret: any;
    beforeAll(async () => { secret = await account('Private Fund', 'ASSET'); });

    it('needs the admin\'s own password; none is a clear 400, a wrong one is refused', async () => {
      const none = await admin.post(`/api/v1/ledger/accounts/${secret.id}/toggle-hidden`, {});
      expect(none.status).toBe(400);
      expect(none.body.message).toBe('Enter your password');
      expect((await admin.post(`/api/v1/ledger/accounts/${secret.id}/toggle-hidden`, { password: 'wrong' })).status).toBe(401);
      const hid = await ok(admin.post(`/api/v1/ledger/accounts/${secret.id}/toggle-hidden`, { password: PASSWORD }));
      expect(hid.isHidden).toBe(true);
      expect((await ok(admin.get('/api/v1/ledger/accounts'))).some((a: any) => a.id === secret.id)).toBe(false);
    });

    it('the audit log says which account was hidden', async () => {
      const row = await ctx.prisma.auditLog.findFirst({ where: { companyId, path: { contains: 'toggle-hidden' } }, orderBy: { createdAt: 'desc' } });
      expect(row!.changes).toMatchObject({ accountName: 'Private Fund', hidden: true, password: '[REDACTED]' });
    });

    it('an accountant can\'t open it, even by id; the admin can', async () => {
      const accountant = (await loginAs(ctx, companyId, 'ACCOUNTANT')).api;
      expect((await accountant.get(`/api/v1/ledger/accounts/${secret.id}`)).status).toBe(404);
      expect((await accountant.get(`/api/v1/ledger/accounts/${secret.id}/entries`)).status).toBe(404);
      expect((await accountant.post(`/api/v1/ledger/accounts/${secret.id}/toggle-hidden`, { password: PASSWORD })).status).toBe(403);
      expect((await ok(admin.get(`/api/v1/ledger/accounts/${secret.id}`))).accountName).toBe('Private Fund');
    });

    it('GeoInfosys support (super admin) can\'t hide, find or open it (no support session: client data is private)', async () => {
      const sup = (await loginAs(ctx, companyId, 'SUPER_ADMIN')).api;
      expect((await sup.post('/api/v1/ledger/accounts/hidden/search', { accountName: 'Private', password: PASSWORD })).status).toBe(403);
      expect((await sup.post(`/api/v1/ledger/accounts/${secret.id}/toggle-hidden`, { password: PASSWORD })).status).toBe(403);
      expect((await sup.get(`/api/v1/ledger/accounts/${secret.id}`)).status).toBe(403);
    });

    it('a hidden account with entries can\'t be deleted; still counts in the reports', async () => {
      const cash = (await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: 'Cash in Hand' } }))!;
      await ok(admin.post('/api/v1/ledger/entries', { debitAccountId: secret.id, creditAccountId: cash.id, amount: 100, dateAd: today }));
      const r = await admin.raw().delete(`/api/v1/ledger/accounts/${secret.id}/hidden`).query({ companyId }).send({ password: PASSWORD });
      expect(r.status).toBe(400);
      expect(r.body.message).toMatch(/can't be deleted/);
      const tb = await ok(admin.get('/api/v1/reports/trial-balance'));
      expect(JSON.stringify(tb)).toContain('Private Fund');
    });
  });
});
