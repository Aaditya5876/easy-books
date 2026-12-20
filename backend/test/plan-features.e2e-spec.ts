import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday, PASSWORD } from './helpers/app';
import { createSchool, billAndRelease, portalLogin } from './helpers/school';
import { ScheduledTasksService } from '../src/application/services/scheduled-tasks.service';
import { tierModules } from '@easy-books/shared';

// Features inside pages that belong to a plan (decided 2026-12-20):
// Standard adds returns, party payments, email with PDF, payment terms and
// credit limits, due reminders, batch/expiry and (schools) online fee payment;
// Premium adds import/export. GeoInfosys can sell any of them to one client as
// an extra. Turning one off stops new use only: old records stay readable.
describe('Plan features', () => {
  let ctx: TestContext;
  const today = nepalToday();
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  type Co = { id: string; admin: Api; adminId: string };
  let basic: Co, standard: Co, premium: Co, basicExtra: Co, noPlan: Co;
  let superAdmin: Api;

  const company = async (name: string, planTier: string | null, extras: string[] = []): Promise<Co> => {
    const c = await createCompany(ctx.prisma, { name, businessType: 'RETAIL', modules: extras });
    if (planTier) await ctx.prisma.company.update({ where: { id: c.id }, data: { planTier, planStatus: 'ACTIVE' } });
    const { user, api } = await loginAs(ctx, c.id, 'ADMIN');
    return { id: c.id, admin: api, adminId: user.id };
  };
  const sale = (co: Co, extra: object = {}) => co.admin.post('/api/v1/sales', {
    clientName: 'Hari Stores', dateAd: today, paymentMethod: 'CREDIT', items: [{ description: 'Rice', quantity: 2, unitPrice: 500 }], ...extra,
  });
  const purchase = (co: Co, extra: object = {}) => co.admin.post('/api/v1/purchases', {
    vendorName: 'Himal Traders', dateAd: today, paymentMethod: 'CREDIT', items: [{ description: 'Sugar', quantity: 1, unitPrice: 400 }], ...extra,
  });
  const planRefusal = (res: { status: number; body: any }) => {
    expect(res.status).toBe(403);
    expect(String(res.body.message)).toMatch(/plan/i);
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    basic = await company('Basic Shop', 'BASIC');
    standard = await company('Standard Shop', 'STANDARD');
    premium = await company('Premium Shop', 'PREMIUM');
    basicExtra = await company('Basic + Returns', 'BASIC', ['FEATURE_RETURNS']);
    noPlan = await company('Old Shop', null);
    superAdmin = (await loginAs(ctx, basic.id, 'SUPER_ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  it('each package includes the agreed features', () => {
    const standardOnly = ['FEATURE_RETURNS', 'FEATURE_PARTY_PAYMENTS', 'FEATURE_EMAIL_PDF', 'FEATURE_PARTY_TERMS', 'FEATURE_DUE_REMINDERS', 'FEATURE_BATCH_EXPIRY'];
    for (const f of [...standardOnly, 'FEATURE_IMPORT_EXPORT', 'FEATURE_ONLINE_FEES']) expect(tierModules('RETAIL', 'BASIC')).not.toContain(f);
    for (const f of standardOnly) {
      expect(tierModules('RETAIL', 'STANDARD')).toContain(f);
      expect(tierModules('RETAIL', 'PREMIUM')).toContain(f);
    }
    expect(tierModules('RETAIL', 'STANDARD')).not.toContain('FEATURE_IMPORT_EXPORT');
    expect(tierModules('RETAIL', 'PREMIUM')).toContain('FEATURE_IMPORT_EXPORT');
    expect(tierModules('SCHOOL', 'BASIC')).not.toContain('FEATURE_ONLINE_FEES');
    expect(tierModules('SCHOOL', 'STANDARD')).toContain('FEATURE_ONLINE_FEES');
    expect(tierModules('RETAIL', 'PREMIUM')).not.toContain('FEATURE_ONLINE_FEES');
  });

  it('login tells the app which features the company has', async () => {
    const mods = async (co: Co) => (await co.admin.get('/api/v1/auth/me')).body.defaultCompany.effectiveModules;
    expect(await mods(basic)).not.toContain('FEATURE_RETURNS');
    expect(await mods(standard)).toContain('FEATURE_RETURNS');
    expect(await mods(basicExtra)).toContain('FEATURE_RETURNS');
  });

  describe('returns (credit and debit notes)', () => {
    it('Basic cannot make returns; Standard, Premium, a paid extra and old unplanned companies can', async () => {
      for (const [co, allowed] of [[basic, false], [standard, true], [premium, true], [basicExtra, true], [noPlan, true]] as const) {
        const s = (await sale(co)).body;
        const res = await co.admin.post('/api/v1/credit-notes', { salesOrderId: s.id, dateAd: today, reason: 'Returned', amount: 100 });
        if (allowed) expect([co, res.status]).toEqual([co, 201]);
        else planRefusal(res);
      }
      const p = (await purchase(basic)).body;
      planRefusal(await basic.admin.post('/api/v1/debit-notes', { purchaseOrderId: p.id, dateAd: today, reason: 'Damaged', amount: 50 }));
    });

    it('a company moved down to Basic still sees its old returns', async () => {
      const s = (await sale(standard)).body;
      const note = (await standard.admin.post('/api/v1/credit-notes', { salesOrderId: s.id, dateAd: today, reason: 'Old', amount: 100 })).body;
      await ctx.prisma.company.update({ where: { id: standard.id }, data: { planTier: 'BASIC' } });
      try {
        const list = await standard.admin.get('/api/v1/credit-notes');
        expect(list.status).toBe(200);
        expect(JSON.stringify(list.body)).toContain(note.id);
        planRefusal(await standard.admin.patch(`/api/v1/credit-notes/${note.id}/cancel`, {}));
      } finally {
        await ctx.prisma.company.update({ where: { id: standard.id }, data: { planTier: 'STANDARD' } });
      }
    });
  });

  it('Basic pays one bill at a time; one payment across several bills needs Standard', async () => {
    for (const [co, allowed] of [[basic, false], [standard, true]] as const) {
      const vendorId = (await co.admin.post('/api/v1/vendors', { name: `Pay Co ${co.id.slice(0, 4)}` })).body.id;
      for (let i = 0; i < 2; i++) expect((await purchase(co, { vendorId, vendorName: `Pay Co ${co.id.slice(0, 4)}` })).status).toBe(201);
      // One bill: every plan.
      const one = await co.admin.post('/api/v1/party-payments', { kind: 'VENDOR', partyId: vendorId, amount: 100, paymentMethod: 'CASH', dateAd: today });
      expect([co.id, one.status]).toEqual([co.id, 201]);
      // 300 left on the first bill + 400 on the second: two bills in one payment.
      const both = await co.admin.post('/api/v1/party-payments', { kind: 'VENDOR', partyId: vendorId, amount: 700, paymentMethod: 'CASH', dateAd: today });
      if (allowed) expect(both.status).toBe(201);
      else planRefusal(both);
    }
  });

  it('emailing a bill or quotation with its PDF needs Standard', async () => {
    const b = (await sale(basic)).body;
    planRefusal(await basic.admin.post(`/api/v1/sales/${b.id}/email`, { to: 'hari@example.com' }));
    const q = (await basic.admin.post('/api/v1/quotations', {
      clientName: 'Hari', dateAd: today, quotationNumber: 'Q-PF-1', totalAmount: 100, items: [{ description: 'x', quantity: 1, unitPrice: 100 }],
    })).body;
    planRefusal(await basic.admin.post(`/api/v1/quotations/${q.id}/email`, { to: 'hari@example.com' }));
    const sb = (await sale(standard)).body;
    expect((await standard.admin.post(`/api/v1/sales/${sb.id}/email`, { to: 'hari@example.com' })).status).toBe(201);
  });

  describe('payment terms and credit limits', () => {
    it('Basic can save a party but not its terms or credit limit', async () => {
      planRefusal(await basic.admin.post('/api/v1/vendors', { name: 'Terms Co', paymentTerms: 'NET-30' }));
      planRefusal(await basic.admin.post('/api/v1/clients', { name: 'Limit Co', creditLimit: 5000 }));
      // The form's default "Immediate" means no terms: allowed.
      const v = await basic.admin.post('/api/v1/vendors', { name: 'Plain Co', phone: '9800000000', paymentTerms: 'Immediate' });
      expect(v.status).toBe(201);
      planRefusal(await basic.admin.put(`/api/v1/vendors/${v.body.id}`, { paymentTerms: 'NET-15' }));
      // Clearing them (or sending what is already saved) is fine.
      expect((await basic.admin.put(`/api/v1/vendors/${v.body.id}`, { name: 'Plain Co 2', paymentTerms: null, creditLimit: null })).status).toBe(200);
      const s = await standard.admin.post('/api/v1/vendors', { name: 'Terms Co', paymentTerms: 'NET-30', creditLimit: 5000 });
      expect(s.status).toBe(201);
    });

    it("on Basic a party's old terms no longer set the bill's due date", async () => {
      for (const [co, expectDue] of [[basic, false], [standard, true]] as const) {
        const client = await ctx.prisma.client.create({ data: { companyId: co.id, name: `Net30 ${co.id.slice(0, 4)}`, paymentTerms: 'NET-30' } });
        const bill = (await sale(co, { clientId: client.id, clientName: client.name })).body;
        expect([co.id, !!bill.dueDate]).toEqual([co.id, expectDue]);
      }
    });
  });

  it('nightly bill-due reminders go only to companies with the feature', async () => {
    for (const co of [basic, standard]) {
      expect((await sale(co, { dateAd: daysAgo(20), dueDate: daysAgo(5), clientName: 'Late Payer' })).status).toBe(201);
    }
    await ctx.app.get(ScheduledTasksService).notifyDueBills();
    const notes = async (co: Co) => ctx.prisma.notification.count({ where: { type: 'BILL_DUE', userId: co.adminId } });
    expect(await notes(basic)).toBe(0);
    expect(await notes(standard)).toBeGreaterThan(0);
  });

  describe('batch numbers and expiry', () => {
    it('Basic cannot save batch or expiry on stock items', async () => {
      planRefusal(await basic.admin.post('/api/v1/inventory', { itemName: 'Paracetamol', quantity: 10, batchNo: 'B-1' }));
      planRefusal(await basic.admin.post('/api/v1/inventory', { itemName: 'Paracetamol', quantity: 10, expiryDate: '2027-01-01' }));
      const item = await basic.admin.post('/api/v1/inventory', { itemName: 'Paracetamol', quantity: 10 });
      expect(item.status).toBe(201);
      planRefusal(await basic.admin.put(`/api/v1/inventory/${item.body.id}`, { expiryAlertDays: 10, password: PASSWORD }));
      expect((await standard.admin.post('/api/v1/inventory', { itemName: 'Paracetamol', quantity: 10, batchNo: 'B-1', expiryDate: '2027-01-01' })).status).toBe(201);
    });

    it('the dashboard lists expiring stock only with the feature', async () => {
      const soon = new Date(Date.now() + 5 * 86_400_000);
      for (const co of [basic, standard]) {
        await ctx.prisma.inventoryItem.create({ data: { companyId: co.id, itemName: 'Syrup', quantity: 3, expiryDate: soon } });
      }
      const expiring = async (co: Co) => (await co.admin.get('/api/v1/dashboard/overview')).body.inventory.expiring.map((e: any) => e.name);
      expect(await expiring(basic)).toEqual([]);
      expect(await expiring(standard)).toContain('Syrup');
    });
  });

  it('import/export bills need Premium; Standard and Basic are refused', async () => {
    const trade = { currency: 'USD', exchangeRate: 133.5, rateType: 'FIXED', priceTerms: 'FOB' };
    planRefusal(await purchase(basic, { trade, paymentMethod: 'CREDIT' }));
    planRefusal(await purchase(standard, { trade }));
    planRefusal(await sale(standard, { trade: { ...trade, country: 'India' } }));
    planRefusal(await purchase(standard, { customs: { duty: 100, vat: 0, paymentMethod: 'CASH' } }));
    expect((await purchase(premium, { trade })).status).toBe(201);
    // A plain rupee bill is fine on any plan.
    expect((await purchase(basic)).status).toBe(201);
  });

  it('GeoInfosys can sell one feature to one client as an extra', async () => {
    const res = await superAdmin.patch(`/api/v1/companies/${basic.id}/package`, { enabledModules: ['FEATURE_IMPORT_EXPORT'] });
    expect(res.status).toBe(200);
    try {
      expect((await purchase(basic, { trade: { currency: 'USD', exchangeRate: 133.5, rateType: 'FIXED', priceTerms: 'FOB' } })).status).toBe(201);
      expect((await superAdmin.patch(`/api/v1/companies/${basic.id}/package`, { enabledModules: ['FEATURE_NOPE'] })).status).toBe(400);
    } finally {
      await superAdmin.patch(`/api/v1/companies/${basic.id}/package`, { enabledModules: [] });
    }
  });

  describe('online fee payment (schools)', () => {
    it('parents of a Basic school see no pay buttons and cannot start a payment; Standard can', async () => {
      for (const [tier, allowed] of [['BASIC', false], ['STANDARD', true]] as const) {
        const school = await createSchool(ctx, 1, []);
        await ctx.prisma.company.update({ where: { id: school.companyId }, data: { planTier: tier, planStatus: 'ACTIVE' } });
        const invoices = await billAndRelease(school);
        const parent = await portalLogin(ctx, school, school.students[0]);
        const gateways = (await parent.get('/api/v1/portal/payment-gateways')).body;
        expect([tier, gateways.esewa]).toEqual([tier, allowed]);
        const start = await parent.post(`/api/v1/portal/pay/esewa/${invoices[school.students[0].id].id}`).set('Origin', 'http://localhost:5173');
        if (allowed) expect(start.status).toBe(201);
        else expect(start.status).toBe(403);
      }
    });
  });
});
