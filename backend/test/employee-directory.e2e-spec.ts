import { createTestApp, resetDb, createCompany, loginAs, TestContext } from './helpers/app';

// The employee picker (Workflow "Assigned to"): enough to contact someone —
// name, role, department, work phone and email — and never pay or bank data.
describe('Employee directory (pickers)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
  });
  afterAll(async () => { await ctx.app.close(); });

  it('shows contact details to staff, but no salary, PAN or bank details', async () => {
    const companyId = (await createCompany(ctx.prisma, { name: 'Dir Co', businessType: 'RETAIL', modules: [] })).id;
    const admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    expect((await admin.post('/api/v1/employees', {
      name: 'Hari Mechanic', designation: 'Mechanic', department: 'Workshop', phone: '9800000001', email: 'hari@dir.test',
      basicSalary: 30000, panNumber: '123456789', bankName: 'NIC', bankAccount: '0001',
    })).status).toBe(201);
    const staff = (await loginAs(ctx, companyId, 'STAFF')).api;
    const res = await staff.get('/api/v1/employees/directory');
    expect(res.status).toBe(200);
    const hari = res.body.find((e: any) => e.name === 'Hari Mechanic');
    expect(hari).toEqual({ id: expect.any(String), name: 'Hari Mechanic', designation: 'Mechanic', department: 'Workshop', phone: '9800000001', email: 'hari@dir.test' });
  });
});
