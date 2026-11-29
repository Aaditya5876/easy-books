import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext } from './helpers/app';
import { adToBs } from '@easy-books/shared';

// Income tax on payslips, FY 2083/84 — numbers worked out by hand.
// Company has no payroll settings → SSF on (11% employee + 20% employer of basic).
// Employer share is income; SSF contributions are deductible up to
// min(actual, ⅓ income, Rs 5,00,000); SSF contributors pay no 1% band;
// women get a 10% rebate. One table for everyone (no married table).
describe('Payroll income tax (FY 2083/84)', () => {
  let ctx: TestContext;
  let admin: Api;
  const month = adToBs(new Date()).slice(0, 7);
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const companyId = (await createCompany(ctx.prisma, { name: 'Tax Co', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    const add = async (key: string, body: object) => {
      const res = await admin.post('/api/v1/employees', body);
      expect([res.status, res.body.message]).toEqual([201, undefined]);
      ids[key] = res.body.id;
    };
    await add('small', { name: 'Small Salary', basicSalary: 50000 });
    await add('big', { name: 'Big Salary', basicSalary: 200000, allowances: { transport: 50000 } });
    await add('him', { name: 'Hari', basicSalary: 150000, gender: 'MALE' });
    await add('her', { name: 'Gita', basicSalary: 150000, gender: 'FEMALE' });
    expect((await admin.post('/api/v1/payroll/process', { month })).status).toBe(201);
  });
  afterAll(async () => { await ctx.app.close(); });

  const pitOf = async (key: string) => {
    const rows = (await admin.get('/api/v1/payroll/summary', { month })).body.payrolls as any[];
    return Number(rows.find((r) => r.employeeId === ids[key]).pit);
  };

  it('50,000 basic with SSF: taxable 5,34,000 sits in the waived 1% band → no tax', async () => {
    expect(await pitOf('small')).toBe(0);
  });

  it('2,50,000 gross with SSF: deduction capped at 5,00,000 → 3,79,600 a year, 31,633.33 a month', async () => {
    expect(await pitOf('big')).toBe(31633.33);
  });

  it('1,50,000 basic with SSF: 82,000 a year → 6,833.33 a month', async () => {
    expect(await pitOf('him')).toBe(6833.33);
  });

  it('the same salary for a woman: 10% rebate → 73,800 a year, 6,150 a month', async () => {
    expect(await pitOf('her')).toBe(6150);
  });

  it('gender is saved, can be changed, and only known values are accepted', async () => {
    const emp = await ctx.prisma.employee.findUnique({ where: { id: ids.her } });
    expect(emp!.gender).toBe('FEMALE');
    expect((await admin.put(`/api/v1/employees/${ids.small}`, { gender: 'X' })).status).toBe(400);
    expect((await admin.put(`/api/v1/employees/${ids.small}`, { gender: 'OTHER' })).status).toBe(200);
  });
});
