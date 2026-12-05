import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { adToBs } from '@easy-books/shared';

// Leave → attendance → payroll, worked by hand. Salary 26,000, 26 working
// days a month → 1,000 a day. In one past BS month (working days wd[0..]):
//   Sick (paid, 3 days/yr): wd0–wd4 with a holiday on wd1 → 4 days: 3 paid + 1 unpaid
//   Casual (paid): half day on wd6                       → 0.5 paid, no deduction
//   Unpaid (unpaid type): wd7 full + wd8 half            → 1.5 unpaid
//   Absent marked on wd9                                  → 1
//   Payroll: absent days 1 + 1.5 + 1 = 3.5 → deduction 3,500
describe('Leave, holidays and payroll', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let empId: string;
  const today = nepalToday();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const shift = (s: string, n: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const month = adToBs(new Date(`${shift(today, -45)}T00:00:00Z`)).slice(0, 7);
  // Working days (not Saturday) of that BS month, in order.
  const wd: string[] = [];
  for (let i = -90; i <= 0; i++) {
    const d = shift(today, i);
    if (adToBs(new Date(`${d}T00:00:00Z`)).startsWith(month) && new Date(`${d}T00:00:00Z`).getUTCDay() !== 6) wd.push(d);
  }
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const types: Record<string, any> = {};
  const ask = (type: string, start: string, end = start, extra: object = {}) =>
    admin.post('/api/v1/leave/requests', { employeeId: empId, leaveTypeId: types[type].id, startDate: start, endDate: end, ...extra });
  const approve = (id: string) => admin.patch(`/api/v1/leave/requests/${id}/approve`, {});

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    empId = (await ok(admin.post('/api/v1/employees', { name: 'Ram', basicSalary: 26000 }))).id;
    await ctx.prisma.employee.update({ where: { id: empId }, data: { dateOfJoining: new Date('2024-01-01T00:00:00Z'), ssfEnrolled: false } });
    types.sick = await ok(admin.post('/api/v1/leave/types', { name: 'Sick', daysPerYear: 3 }));
    types.casual = await ok(admin.post('/api/v1/leave/types', { name: 'Casual', daysPerYear: 5 }));
    types.unpaid = await ok(admin.post('/api/v1/leave/types', { name: 'Unpaid', daysPerYear: 0, isPaid: false }));
  });
  afterAll(async () => { await ctx.app.close(); });

  it('holidays: added, listed with the BS date, a day only once', async () => {
    const h = await ok(admin.post('/api/v1/leave/holidays', { date: wd[1], name: 'Festival' }));
    expect(h.dateBs).toBe(adToBs(new Date(`${wd[1]}T00:00:00Z`)));
    expect((await admin.post('/api/v1/leave/holidays', { date: wd[1], name: 'Again' })).status).toBe(409);
    expect((await ok(admin.get('/api/v1/leave/holidays'))).map((x: any) => x.name)).toEqual(['Festival']);
  });

  it('leave beyond the balance: the preview shows paid and unpaid days; the holiday isn\'t a leave day', async () => {
    const body = { employeeId: empId, leaveTypeId: types.sick.id, startDate: wd[0], endDate: wd[4] };
    const p = await ok(admin.post('/api/v1/leave/requests/preview', body));
    const expected = wd.slice(0, 5).filter((d) => d !== wd[1]);
    expect(p).toMatchObject({ totalDays: 4, paidDays: 3, unpaidDays: 1, available: 3, isPaidType: true });
    expect(p.days.filter((d: string) => expected.includes(d))).toEqual(expected);
    const r = await ok(ask('sick', wd[0], wd[4]));
    expect([Number(r.totalDays), Number(r.unpaidDays)]).toEqual([4, 1]);
    await ok(approve(r.id));
    const bal = await ctx.prisma.leaveBalance.findFirst({ where: { employeeId: empId, leaveTypeId: types.sick.id } });
    expect([Number(bal!.usedDays), Number(bal!.remainingDays)]).toEqual([3, 0]);
    const att = await ctx.prisma.attendance.findMany({ where: { employeeId: empId }, orderBy: { date: 'asc' } });
    expect(att.map((a) => [iso(a.date), a.status])).toEqual(expected.map((d) => [d, 'LEAVE']));
    expect(att[att.length - 1].notes).toBe('Sick (1 day(s) unpaid)');
  });

  it('half-day leave: 0.5 of the balance, the day stays a half day', async () => {
    const r = await ok(ask('casual', wd[6], wd[6], { halfDay: true }));
    expect(Number(r.totalDays)).toBe(0.5);
    await ok(approve(r.id));
    const row = await ctx.prisma.attendance.findFirst({ where: { employeeId: empId, date: new Date(`${wd[6]}T00:00:00Z`) } });
    expect([row!.status, row!.notes]).toEqual(['HALF_DAY', 'Casual (half-day leave)']);
    expect((await ask('casual', wd[6], wd[7], { halfDay: true })).body.message).toMatch(/one day/);
  });

  it('unpaid leave (a full and a half day), an absence; Absent can\'t go on a holiday', async () => {
    await ok(approve((await ok(ask('unpaid', wd[7]))).id));
    await ok(approve((await ok(ask('unpaid', wd[8], wd[8], { halfDay: true }))).id));
    await ok(admin.post('/api/v1/attendance', { employeeId: empId, date: wd[9], status: 'ABSENT' }));
    const r = await admin.post('/api/v1/attendance', { employeeId: empId, date: wd[1], status: 'ABSENT' });
    expect([r.status, r.body.message]).toEqual([400, expect.stringMatching(/is a holiday \(Festival\)/)]);
    const onLeave = await admin.post('/api/v1/attendance', { employeeId: empId, date: wd[0], status: 'PRESENT' });
    expect(onLeave.body.message).toMatch(/on approved leave/);
  });

  it('payroll deducts the unpaid days (beyond the balance, unpaid type, half days) and the absence: 3.5 days = 3,500', async () => {
    await ok(admin.post('/api/v1/payroll/calculate', { employeeId: empId, month }));
    const pay = await ctx.prisma.payroll.findFirst({ where: { employeeId: empId, month } });
    expect([Number(pay!.absentDays), Number(pay!.halfDays), Number(pay!.absentDeduction)]).toEqual([3.5, 0, 3500]);
  });

  it('once that salary is paid, a leave that would change it can\'t be approved or cancelled', async () => {
    const pay = await ctx.prisma.payroll.findFirst({ where: { employeeId: empId, month } });
    await ok(admin.patch(`/api/v1/payroll/${pay!.id}/mark-paid`, { paymentMethod: 'CASH' }));
    const late = await ok(ask('unpaid', wd[10]));
    const r = await approve(late.id);
    expect([r.status, r.body.message]).toEqual([400, expect.stringMatching(`Salary for ${month} is already paid`)]);
    const unpaidReq = await ctx.prisma.leaveRequest.findFirst({ where: { employeeId: empId, leaveTypeId: types.unpaid.id, status: 'APPROVED' } });
    expect((await admin.patch(`/api/v1/leave/requests/${unpaidReq!.id}/cancel`, {})).body.message).toMatch(/already paid/);
    // A paid leave that doesn't touch pay is still fine.
    await ok(approve((await ok(ask('casual', wd[11]))).id));
  });

  it('clear messages: a Saturday, a present day, after the last working day', async () => {
    let sat = today;
    while (new Date(`${sat}T00:00:00Z`).getUTCDay() !== 6) sat = shift(sat, 1);
    expect((await ask('casual', sat)).body.message).toMatch(/Saturday or a holiday — not a working day/);
    await ok(admin.post('/api/v1/attendance', { employeeId: empId, date: wd[12], status: 'PRESENT', checkInTime: '09:00' }));
    expect((await ask('casual', wd[12])).body.message).toMatch(/Ram was present on/);
    await ctx.prisma.employee.update({ where: { id: empId }, data: { lastWorkingDate: new Date(`${shift(today, 3)}T00:00:00Z`) } });
    expect((await ask('casual', shift(today, 5), shift(today, 6))).body.message).toMatch(/last working day/);
    await ctx.prisma.employee.update({ where: { id: empId }, data: { lastWorkingDate: null } });
  });

  it('a leave type\'s new days per year updates this year\'s balance; a type in use can\'t be deleted', async () => {
    await ok(admin.put(`/api/v1/leave/types/${types.casual.id}`, { daysPerYear: 8 }));
    const fy = (await ok(admin.get('/api/v1/leave/self/context'))).fiscalYear ?? null;
    const bal = await ctx.prisma.leaveBalance.findFirst({ where: { employeeId: empId, leaveTypeId: types.casual.id }, orderBy: { fiscalYear: 'desc' } });
    expect([Number(bal!.totalDays), Number(bal!.usedDays), Number(bal!.remainingDays)]).toEqual([8, 1.5, 6.5]);
    expect(fy === null || typeof fy === 'string').toBe(true);
    const del = await admin.del(`/api/v1/leave/types/${types.casual.id}`);
    expect([del.status, del.body.message]).toEqual([400, expect.stringMatching(/"Casual" has \d+ leave request\(s\), so it can't be deleted/)]);
  });

  it('carry-over: added to the new year\'s allowance, once only', async () => {
    const next = await ctx.prisma.leaveBalance.findFirst({ where: { employeeId: empId, leaveTypeId: types.casual.id } });
    const from = next!.fiscalYear;
    const to = `${Number(from.slice(0, 4)) + 1}-${String(Number(from.slice(0, 4)) + 2).slice(-2)}`;
    await ok(admin.post('/api/v1/leave/balances/carryover', {}, { fromFiscalYear: from, toFiscalYear: to }));
    const nb = await ctx.prisma.leaveBalance.findFirst({ where: { employeeId: empId, leaveTypeId: types.casual.id, fiscalYear: to } });
    expect([Number(nb!.totalDays), Number(nb!.carriedDays), Number(nb!.remainingDays)]).toEqual([8 + 6.5, 6.5, 14.5]);
    const again = await admin.post('/api/v1/leave/balances/carryover', {}, { fromFiscalYear: from, toFiscalYear: to });
    expect([again.status, again.body.message]).toEqual([400, expect.stringMatching(/already carried over/)]);
  });

  it('staff: withdraw a waiting or not-yet-started leave, not one already taken; no check-in after the last day', async () => {
    const st = await loginAs(ctx, companyId, 'STAFF');
    const staff = st.api;
    await ok(staff.get('/api/v1/leave/self/context')); // links the employee record
    const me = await ctx.prisma.employee.findFirst({ where: { companyId, email: { equals: st.user.email, mode: 'insensitive' } } });
    await ctx.prisma.employee.update({ where: { id: me!.id }, data: { dateOfJoining: new Date('2024-01-01T00:00:00Z') } });
    let past = shift(today, -2);
    while (new Date(`${past}T00:00:00Z`).getUTCDay() === 6) past = shift(past, -1);
    const taken = await ok(staff.post('/api/v1/leave/self/requests', { leaveTypeId: types.unpaid.id, startDate: past, endDate: past }));
    await ok(approve(taken.id));
    const r = await staff.patch(`/api/v1/leave/self/requests/${taken.id}/cancel`, {});
    expect([r.status, r.body.message]).toEqual([400, expect.stringMatching(/already started/)]);
    let future = shift(today, 7);
    while (new Date(`${future}T00:00:00Z`).getUTCDay() === 6) future = shift(future, 1);
    const later = await ok(staff.post('/api/v1/leave/self/requests', { leaveTypeId: types.casual.id, startDate: future, endDate: future }));
    await ok(approve(later.id));
    await ok(staff.patch(`/api/v1/leave/self/requests/${later.id}/cancel`, {}));

    await ctx.prisma.employee.update({ where: { id: me!.id }, data: { lastWorkingDate: new Date(`${shift(today, -1)}T00:00:00Z`) } });
    const ci = await staff.post('/api/v1/attendance/self', { action: 'IN' });
    expect([ci.status, ci.body.message]).toEqual([400, expect.stringMatching(/last working day was/)]);
  });
});
