import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { ledgerTotals } from './helpers/school';
import { ScheduledTasksService } from '../src/application/services/scheduled-tasks.service';

// A bank guarantee is a promise, so it is not booked; the margin the bank
// blocks, its commission and any claim are. Expiring ones are reminded.
describe('Bank guarantees', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let nabil: string;
  const today = nepalToday();
  const plus = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  const bal = async (name: string) => Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);
  const bank = async () => Number((await admin.get(`/api/v1/bank-accounts/${nabil}`)).body.currentBalance);
  const balanced = async () => {
    const t = await ledgerTotals(admin);
    expect(t.debit).toBeCloseTo(t.credit, 2);
  };
  const give = (extra: object = {}) => admin.post('/api/v1/bank-guarantees', {
    direction: 'GIVEN', kind: 'PERFORMANCE', bgNumber: 'BG-1', partyName: 'Nepal Telecom', amount: 500000,
    marginAmount: 50000, commission: 2500, issuedDateAd: today, expiryDateAd: plus(180), ...extra,
  });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    nabil = (await admin.post('/api/v1/bank-accounts', { bankName: 'Nabil Bank', accountNumber: '001', openingBalance: 100000 })).body.id;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('a guarantee we give', () => {
    let bgId: string;

    it('only the margin and commission move money; no fake contingent entries', async () => {
      const res = await give();
      expect([res.status, res.body.message]).toEqual([201, undefined]);
      bgId = res.body.id;
      expect(res.body).toMatchObject({ bankName: 'Nabil Bank', bankAccountId: nabil, direction: 'GIVEN', status: 'ACTIVE' });
      expect(await bank()).toBe(100000 - 50000 - 2500);
      expect(await bal('BG Margin (held by bank)')).toBe(50000);
      expect(await bal('Bank Charges')).toBe(2500);
      expect(await ctx.prisma.ledgerAccount.count({ where: { companyId, accountName: { contains: 'Contingent' } } })).toBe(0);
      await balanced();
    });

    it('bad input is refused', async () => {
      expect((await give({ marginAmount: 600000 })).body.message).toBeTruthy();
      expect((await give({ marginAmount: 600000 })).status).toBe(400);
      expect((await give({ expiryDateAd: plus(-1) })).status).toBe(400);
      expect((await give({ amount: 0 })).status).toBe(400);
    });

    it('editing can change details, never the amount or the company', async () => {
      expect((await admin.patch(`/api/v1/bank-guarantees/${bgId}`, { notes: 'Tender NT-55' })).status).toBe(200);
      // Amount and company in the body are ignored, never saved.
      await admin.patch(`/api/v1/bank-guarantees/${bgId}`, { amount: 1 });
      const other = (await createCompany(ctx.prisma, { name: 'Other', businessType: 'RETAIL', modules: [] })).id;
      await admin.patch(`/api/v1/bank-guarantees/${bgId}`, { companyId: other });
      const saved = await ctx.prisma.bankGuarantee.findUnique({ where: { id: bgId } });
      expect([saved!.companyId, Number(saved!.amount), saved!.notes]).toEqual([companyId, 500000, 'Tender NT-55']);
    });

    it('extend: a later expiry date, and its fee comes out of the bank', async () => {
      expect((await admin.post(`/api/v1/bank-guarantees/${bgId}/extend`, { expiryDateAd: plus(100) })).status).toBe(400);
      const res = await admin.post(`/api/v1/bank-guarantees/${bgId}/extend`, { expiryDateAd: plus(365), commission: 1000 });
      expect(res.status).toBe(201);
      expect(await bank()).toBe(46500);
      expect(await bal('Bank Charges')).toBe(3500);
    });

    it('released: closed, and the margin comes back to the bank', async () => {
      const res = await admin.post(`/api/v1/bank-guarantees/${bgId}/release`, {});
      expect([res.status, res.body.status]).toEqual([201, 'RELEASED']);
      expect(await bank()).toBe(96500);
      expect(await bal('BG Margin (held by bank)')).toBe(0);
      expect((await admin.post(`/api/v1/bank-guarantees/${bgId}/release`, {})).body.message).toBe('This guarantee is already released');
      await balanced();
    });

    it('claimed against us: the margin is used first, the rest comes out of the bank', async () => {
      const bg = (await give({ bgNumber: 'BG-2', amount: 300000, marginAmount: 30000, commission: 0 })).body.id;
      const before = await bank();
      expect((await admin.post(`/api/v1/bank-guarantees/${bg}/claim`, { amount: 400000 })).status).toBe(400);
      const res = await admin.post(`/api/v1/bank-guarantees/${bg}/claim`, { amount: 100000 });
      expect([res.status, res.body.status]).toEqual([201, 'CLAIMED']);
      expect(await bal('Guarantee Claims (loss)')).toBe(100000);
      expect(await bal('BG Margin (held by bank)')).toBe(0);
      expect(await bank()).toBe(before - 70000);
      await balanced();
    });

    it('a claim smaller than the margin: what is left of the margin comes back', async () => {
      const bg = (await give({ bgNumber: 'BG-3', amount: 100000, marginAmount: 40000, commission: 0 })).body.id;
      const before = await bank();
      await admin.post(`/api/v1/bank-guarantees/${bg}/claim`, { amount: 10000 });
      expect(await bank()).toBe(before + 30000);
      expect(await bal('BG Margin (held by bank)')).toBe(0);
      await balanced();
    });
  });

  describe('a guarantee we receive', () => {
    it('costs nothing; claiming it brings the money into our bank', async () => {
      const before = await bank();
      const res = await admin.post('/api/v1/bank-guarantees', {
        direction: 'RECEIVED', kind: 'ADVANCE', bgNumber: 'HT-77', partyName: 'Himal Traders', bankName: 'NIC Asia',
        amount: 20000, marginAmount: 5000, commission: 500, issuedDateAd: today, expiryDateAd: plus(90),
      });
      expect(res.status).toBe(201);
      expect([Number(res.body.marginAmount), Number(res.body.commission), res.body.bankAccountId]).toEqual([0, 0, null]);
      expect(await bank()).toBe(before);
      await admin.post(`/api/v1/bank-guarantees/${res.body.id}/claim`, { amount: 20000 });
      expect(await bank()).toBe(before + 20000);
      expect(await bal('Guarantee Claims Received')).toBe(20000);
      await balanced();
    });

    it('a received one needs the bank name', async () => {
      const res = await admin.post('/api/v1/bank-guarantees', { direction: 'RECEIVED', bgNumber: 'X', partyName: 'Y', amount: 1000, issuedDateAd: today, expiryDateAd: plus(10) });
      expect([res.status, res.body.message]).toEqual([400, 'Bank name is required (the bank that gave the guarantee)']);
    });
  });

  describe('expiry reminders', () => {
    let soon: string;
    const tasks = () => ctx.app.get(ScheduledTasksService);
    const notes = () => ctx.prisma.notification.findMany({ where: { type: 'BANK_GUARANTEE_EXPIRING', user: { role: 'ADMIN' }, referenceId: soon } });

    it('one reminder when it gets within 7 days; not again the next night', async () => {
      soon = (await give({ bgNumber: 'BG-9', marginAmount: 0, commission: 0, expiryDateAd: plus(5) })).body.id;
      await tasks().notifyBankGuarantees();
      const list = await notes();
      expect(list).toHaveLength(1);
      expect(list[0].title).toBe('Bank guarantee BG-9 expires in 5 days');
      await tasks().notifyBankGuarantees();
      expect(await notes()).toHaveLength(1);
    });

    it('the Dashboard lists it; extending starts the reminders over', async () => {
      const dash = (await admin.get('/api/v1/dashboard/overview')).body;
      expect(dash.guarantees.expiring.map((b: any) => [b.bgNumber, b.daysLeft])).toEqual([['BG-9', 5]]);
      await admin.post(`/api/v1/bank-guarantees/${soon}/extend`, { expiryDateAd: plus(6) });
      expect((await ctx.prisma.bankGuarantee.findUnique({ where: { id: soon } }))!.reminderStage).toBeNull();
    });

    it('older screens closing by status still work', async () => {
      const res = await admin.patch(`/api/v1/bank-guarantees/${soon}`, { status: 'EXPIRED' });
      expect([res.status, res.body.status]).toEqual([200, 'EXPIRED']);
    });
  });
});
