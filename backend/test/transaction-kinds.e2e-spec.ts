import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { ledgerTotals } from './helpers/school';

// Transactions = money with no bill (no VAT / TDS): expenses, other income,
// the owner adding or taking money, and moving money between cash and bank.
// Buying and selling go through Purchase / Sales instead.
describe('Transactions: kinds of money without a bill', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const bal = async (accountName: string) =>
    Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName } }))?.currentBalance ?? 0);
  const post = (body: object) => admin.post('/api/v1/transactions', { dateAd: today, type: 'CASH', status: 'COMPLETED', description: 'x', ...body });
  const balanced = async () => {
    const t = await ledgerTotals(admin);
    expect(t.debit).toBeCloseTo(t.credit, 2);
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  it('owner adds money to the bank: Dr Bank, Cr Owner\'s Capital', async () => {
    const res = await post({ category: 'INVESTMENT', type: 'BANK', amount: 200000, description: 'Owner capital', partyName: 'Jogindar' });
    expect([res.status, res.body.message]).toEqual([201, undefined]);
    expect(await bal('Bank Account')).toBe(200000);
    expect(await bal("Owner's Capital")).toBe(200000);
    await balanced();
  });

  it('cash taken out of the bank: Dr Cash, Cr Bank', async () => {
    expect((await post({ category: 'TRANSFER', type: 'CASH', amount: 50000, description: 'Cash withdrawn' })).status).toBe(201);
    expect(await bal('Cash in Hand')).toBe(50000);
    expect(await bal('Bank Account')).toBe(150000);
  });

  it('cash deposited into the bank: Dr Bank, Cr Cash', async () => {
    expect((await post({ category: 'TRANSFER', type: 'BANK', amount: 10000, description: 'Deposit' })).status).toBe(201);
    expect(await bal('Cash in Hand')).toBe(40000);
    expect(await bal('Bank Account')).toBe(160000);
    await balanced();
  });

  it('an expense with no account chosen goes to General Expenses — never to Purchase Expenses', async () => {
    expect((await post({ category: 'EXPENSE', amount: 300, description: 'Tea and snacks', partyName: 'Hari Tea Stall' })).status).toBe(201);
    expect(await bal('General Expenses')).toBe(300);
    expect(await bal('Purchase Expenses')).toBe(0);
    expect(await bal('Cash in Hand')).toBe(39700);
  });

  it('an expense to a chosen account (Shop Rent)', async () => {
    const rent = (await admin.post('/api/v1/ledger/accounts', { accountName: 'Shop Rent', accountType: 'EXPENSE' })).body.id;
    expect((await post({ category: 'EXPENSE', amount: 15000, description: 'Rent Mangsir', partyName: 'House owner', debitAccountId: rent })).status).toBe(201);
    expect(await bal('Shop Rent')).toBe(15000);
    expect(await bal('Cash in Hand')).toBe(24700);
  });

  it('pay later: owed until marked paid, then cash goes out', async () => {
    const res = await post({ category: 'EXPENSE', status: 'PENDING', amount: 2000, description: 'Plumber', partyName: 'Ram Plumber' });
    expect(res.status).toBe(201);
    expect(await bal('Accounts Payable')).toBe(2000);
    expect(await bal('Cash in Hand')).toBe(24700);
    expect((await admin.put(`/api/v1/transactions/${res.body.id}`, { status: 'COMPLETED' })).status).toBe(200);
    expect(await bal('Accounts Payable')).toBe(0);
    expect(await bal('Cash in Hand')).toBe(22700);
    expect(await bal('General Expenses')).toBe(2300);
    await balanced();
  });

  it('other income with no account chosen goes to Other Income — not Sales Revenue', async () => {
    expect((await post({ category: 'INCOME', type: 'BANK', amount: 1200, description: 'Bank interest', partyName: 'NIC Asia' })).status).toBe(201);
    expect(await bal('Other Income')).toBe(1200);
    expect(await bal('Sales Revenue')).toBe(0);
    expect(await bal('Bank Account')).toBe(161200);
  });

  it('owner takes money out: Dr Owner\'s Drawings, Cr Cash', async () => {
    expect((await post({ category: 'HAND_OUTS', amount: 5000, description: 'Household', partyName: 'Jogindar' })).status).toBe(201);
    // Equity account: money taken out lowers the owner's equity, so its balance is −5,000.
    expect(await bal("Owner's Drawings")).toBe(-5000);
    expect(await bal('Cash in Hand')).toBe(17700);
    await balanced();
  });

  it('owner money and transfers happen now — "pay later" is refused for them', async () => {
    for (const category of ['INVESTMENT', 'HAND_OUTS', 'TRANSFER']) {
      const res = await post({ category, status: 'PENDING', amount: 100 });
      expect([category, res.status]).toEqual([category, 400]);
      expect(res.body.message).toMatch(/paid now/i);
    }
  });

  it('a transfer must say which way (to cash or to bank)', async () => {
    const res = await post({ category: 'TRANSFER', type: 'CHEQUE', amount: 100 });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Cash or Bank/);
  });
});
