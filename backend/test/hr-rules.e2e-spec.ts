import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { ledgerTotals } from './helpers/school';
import { adToBs, bsToAd, monthlySalaryTax, salaryTaxOnExtra } from '@easy-books/shared';

// Employees, attendance and payroll rules: PAN, SSF per person, no attendance
// outside someone's working days, salary in proportion for joiners / leavers,
// Dashain bonus by service, tax including bonus and overtime, booked in its
// month, paid from cash or a bank.
describe('HR rules', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let nabil: string;
  const today = nepalToday();
  const thisMonth = adToBs(new Date(`${today}T00:00:00Z`)).slice(0, 7);
  const [ty, tm] = thisMonth.split('-').map(Number);
  const prev = `${tm === 1 ? ty - 1 : ty}-${String(tm === 1 ? 12 : tm - 1).padStart(2, '0')}`;
  const next = `${tm === 12 ? ty + 1 : ty}-${String(tm === 12 ? 1 : tm + 1).padStart(2, '0')}`;
  const ad = (bs: string) => { const d = bsToAd(bs); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10); };
  const dayShift = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const prevStart = ad(`${prev}-01`);
  const prevEndExclusive = ad(`${thisMonth}-01`);
  const prevDays = Math.round((Date.parse(prevEndExclusive) - Date.parse(prevStart)) / 86_400_000);
  const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const payslip = async (name: string, month = prev) => ctx.prisma.payroll.findFirst({ where: { companyId, month, employee: { name } } });
  const bal = async (name: string) => Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);

  let ram: any; let hari: any; let big: any; let sita: any;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'JBL', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    nabil = (await admin.post('/api/v1/bank-accounts', { bankName: 'Nabil Bank', accountNumber: '001', openingBalance: 1000000 })).body.id;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('employees', () => {
    it('PAN is 9 digits or blank', async () => {
      expect((await admin.post('/api/v1/employees', { name: 'X', panNumber: 'abc' })).status).toBe(400);
      expect((await admin.post('/api/v1/employees', { name: 'X', panNumber: '12345' })).status).toBe(400);
      expect((await admin.post('/api/v1/employees', { name: 'Ok PAN', panNumber: '123456789' })).status).toBe(201);
      expect((await admin.post('/api/v1/employees', { name: 'No PAN', panNumber: '' })).status).toBe(201);
    });

    it('joiner, leaver, high earner outside SSF, and Sita in SSF by default', async () => {
      // Ram joins on the 11th of last month; Hari's last day was the 10th.
      ram = (await admin.post('/api/v1/employees', { name: 'Ram', basicSalary: 30000, dateOfJoining: ad(`${prev}-11`) })).body;
      hari = (await admin.post('/api/v1/employees', { name: 'Hari', basicSalary: 30000, dateOfJoining: '2020-01-01', lastWorkingDate: ad(`${prev}-10`), status: 'INACTIVE' })).body;
      big = (await admin.post('/api/v1/employees', { name: 'Manager', basicSalary: 150000, dateOfJoining: '2020-01-01', ssfEnrolled: false })).body;
      sita = (await admin.post('/api/v1/employees', { name: 'Sita', basicSalary: 50000, gender: 'FEMALE', dateOfJoining: '2020-01-01' })).body;
      expect([ram.id, hari.id, big.ssfEnrolled, sita.ssfEnrolled]).toEqual([expect.any(String), expect.any(String), false, null]);
      expect((await admin.put(`/api/v1/employees/${hari.id}`, { lastWorkingDate: '2019-01-01' })).status).toBe(400);
    });
  });

  describe('attendance', () => {
    it('not in the future, not before joining, not after the last day, not for a deleted employee', async () => {
      const future = await admin.post('/api/v1/attendance', { employeeId: sita.id, date: dayShift(today, 5), status: 'ABSENT' });
      expect([future.status, future.body.message]).toEqual([400, "Attendance can't be marked for a future date"]);
      const early = await admin.post('/api/v1/attendance', { employeeId: ram.id, date: ad(`${prev}-05`), status: 'ABSENT' });
      expect([early.status, early.body.message]).toEqual([400, `Ram joined on ${ad(`${prev}-11`)} — no attendance before that`]);
      const late = await admin.post('/api/v1/attendance', { employeeId: hari.id, date: ad(`${prev}-15`), status: 'PRESENT' });
      expect([late.status, late.body.message]).toEqual([400, `Hari's last working day was ${ad(`${prev}-10`)}`]);
      const gone = (await admin.post('/api/v1/employees', { name: 'Gone', basicSalary: 0 })).body;
      await admin.del(`/api/v1/employees/${gone.id}`);
      expect((await admin.post('/api/v1/attendance', { employeeId: gone.id, date: today, status: 'PRESENT' })).status).toBe(404);
      expect((await admin.post('/api/v1/attendance', { employeeId: ram.id, date: ad(`${prev}-15`), status: 'ABSENT' })).status).toBe(201);
    });
  });

  describe('payroll', () => {
    beforeAll(async () => {
      // Dashain bonus in last month.
      await ctx.prisma.companyPayrollSettings.upsert({
        where: { companyId },
        create: { companyId, dashainBonusApplicable: true, dashainBonusMonth: String(Number(prev.split('-')[1])) },
        update: { dashainBonusApplicable: true, dashainBonusMonth: String(Number(prev.split('-')[1])) },
      });
    });

    it("a month that hasn't started is refused", async () => {
      const res = await admin.post('/api/v1/payroll/process', { companyId, month: next });
      expect([res.status, res.body.message]).toEqual([400, `Payroll for ${next} can't be run before the month starts`]);
    });

    it('joiner and leaver are paid for the days they worked; the leaver is still included', async () => {
      expect((await admin.post('/api/v1/payroll/process', { companyId, month: prev })).status).toBe(201);
      const ramSlip = (await payslip('Ram'))!;
      const ramDays = prevDays - 10;
      expect([ramSlip.payableDays, ramSlip.monthDays, Number(ramSlip.grossSalary)]).toEqual([ramDays, prevDays, r2(30000 * ramDays / prevDays)]);
      const hariSlip = (await payslip('Hari'))!;
      expect([hariSlip.payableDays, Number(hariSlip.grossSalary)]).toEqual([10, r2(30000 * 10 / prevDays)]);
      // Ram's one absent day is charged at the normal per-day rate (gross / 26).
      expect(Number(ramSlip.absentDeduction)).toBe(r2(30000 / 26));
    });

    it('Dashain bonus: full for a year or more, in proportion when newer', async () => {
      expect(Number((await payslip('Sita'))!.bonusAmount)).toBe(50000);
      const ramServed = Math.round((Date.parse(prevEndExclusive) - Date.parse(ad(`${prev}-11`))) / 86_400_000);
      expect(Number((await payslip('Ram'))!.bonusAmount)).toBe(r2(30000 * ramServed / 365));
    });

    it('SSF per person: the manager is out of SSF, Sita (company default) is in', async () => {
      expect(Number((await payslip('Manager'))!.ssfEmployee)).toBe(0);
      expect(Number((await payslip('Sita'))!.ssfEmployee)).toBe(5500);
    });

    it('salary tax includes the bonus, taxed once at its band (not as 12 bonuses)', async () => {
      const slip = (await payslip('Manager'))!;
      const expected = r2(monthlySalaryTax({ monthlyGross: 150000 }) + salaryTaxOnExtra({ monthlyGross: 150000 }, 150000));
      expect(expected).toBe(40000); // 10,000 regular + 30,000 on the bonus (20% band)
      expect(Number(slip.pit)).toBe(expected);
    });

    it('booked on the last day of that month', async () => {
      const slip = (await payslip('Sita'))!;
      const entry = await ctx.prisma.ledgerEntry.findFirst({ where: { companyId, referenceType: 'PAYROLL_ACCRUAL', referenceId: slip.id } });
      expect(entry!.dateAd.toISOString().slice(0, 10)).toBe(dayShift(prevEndExclusive, -1));
      const t = await ledgerTotals(admin);
      expect(t.debit).toBeCloseTo(t.credit, 2);
    });

    it("can't delete someone with salary not paid yet", async () => {
      const res = await admin.del(`/api/v1/employees/${sita.id}`);
      expect([res.status, res.body.message]).toEqual([400, "Can't delete Sita: 1 salary month(s) not paid yet — pay them in Payroll first"]);
    });

    it('pay one from the bank, the rest with "Pay all" in cash', async () => {
      const slip = (await payslip('Sita'))!;
      const before = Number((await admin.get(`/api/v1/bank-accounts/${nabil}`)).body.currentBalance);
      expect((await admin.patch(`/api/v1/payroll/${slip.id}/mark-paid`, { paymentMethod: 'BANK_TRANSFER', bankAccountId: nabil })).status).toBe(200);
      expect(Number((await admin.get(`/api/v1/bank-accounts/${nabil}`)).body.currentBalance)).toBe(r2(before - Number(slip.netSalary)));
      const cash = await bal('Cash in Hand');
      const res = await admin.post('/api/v1/payroll/pay-month', { companyId, month: prev, paymentMethod: 'CASH' });
      expect([res.status, res.body.paid]).toEqual([201, 3]);
      expect(await bal('Cash in Hand')).toBe(r2(cash - res.body.total));
      expect(await bal('Salary Payable')).toBeCloseTo(0, 2);
      expect((await admin.del(`/api/v1/employees/${sita.id}`)).status).toBe(200);
    });
  });
});
