import { Injectable, Optional, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { QUEUE_NAMES } from '../../../core/queue/bull.client';
import { adToBs, bsToAd, monthlySalaryTax, salaryTaxOnExtra } from '@easy-books/shared';
import { nepalToday } from '../../../core/utils/bills-due';
import { LedgerPostingService } from './ledger-posting.service';
import { NotificationServiceImpl } from './notification.service.impl';
import { holidayKeys, leaveDays } from '../../../core/utils/leave-days';

export interface PayrollResult {
  employeeId: string;
  employeeName: string;
  month: string;
  basicSalary: number;
  allowances: number;
  grossSalary: number;
  absentDays: number;
  halfDays: number;
  absentDeduction: number;
  hoursShortfallDeduction: number;
  incompleteAttendanceDays: number;
  overtimeAmount: number;
  ssfEmployee: number;
  ssfEmployer: number;
  pit: number;
  dashainBonus: number;
  isDashainBonus: boolean;
  netSalary: number;
}

// "HH:mm" -> minutes since midnight, or null if unparseable/out of range.
function parseTimeToMinutes(time: string | null | undefined): number | null {
  if (!time) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

// Hours between two "HH:mm" strings, or null if unparseable or non-positive
// (e.g. checkOut before checkIn) — callers must treat null as "can't judge
// this day" rather than guessing, never as a zero-hour shortfall.
function hoursBetween(start: string | null | undefined, end: string | null | undefined): number | null {
  const startMin = parseTimeToMinutes(start);
  const endMin = parseTimeToMinutes(end);
  if (startMin === null || endMin === null) return null;
  const diff = endMin - startMin;
  if (diff <= 0) return null;
  return diff / 60;
}

function calculateSSF(basicSalary: number, employeeRate: number, employerRate: number) {
  return {
    employee: Number((basicSalary * (employeeRate / 100)).toFixed(2)),
    employer: Number((basicSalary * (employerRate / 100)).toFixed(2)),
  };
}


// Maps dashainBonusMonth setting (name or number string) to BS month number
function getDashainMonthNumber(value: string | null | undefined): number | null {
  if (!value) return null;
  const num = parseInt(value, 10);
  if (!isNaN(num) && num >= 1 && num <= 12) return num;
  const names: Record<string, number> = {
    baishakh: 1, jestha: 2, ashadh: 3, shrawan: 4, bhadra: 5, aswin: 6,
    kartik: 7, mangsir: 8, poush: 9, magh: 10, falgun: 11, chaitra: 12,
  };
  return names[value.toLowerCase()] ?? null;
}

@Injectable()
export class PayrollEngineService {
  constructor(
    private readonly prisma: PrismaService,
    // Absent when QUEUES_ENABLED is false (Vercel) — payroll then runs inline.
    @Optional() @InjectQueue(QUEUE_NAMES.PAYROLL) private readonly payrollQueue: Queue | undefined,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly notifications: NotificationServiceImpl,
  ) {}

  // Who gets a payslip on "Generate Payroll": active, not deleted, and with
  // something to pay. Deleted employees kept status ACTIVE and were still paid;
  // logins' auto-created employee records (salary 0) got empty NPR 0 payslips.
  // Everyone who worked any day of the month: active, or left during / after
  // it (last working day set), and joined before it ended.
  private async payableEmployees(companyId: string, month: string) {
    const { startAd, endAd } = bsMonthRange(month);
    const employees = await this.prisma.employee.findMany({
      where: {
        companyId, deletedAt: null,
        OR: [{ status: 'ACTIVE' }, { lastWorkingDate: { gte: startAd } }],
        AND: [
          { OR: [{ dateOfJoining: null }, { dateOfJoining: { lt: endAd } }] },
          { OR: [{ lastWorkingDate: null }, { lastWorkingDate: { gte: startAd } }] },
        ],
      },
    });
    const allowanceTotal = (a: unknown) =>
      a && typeof a === 'object' ? Object.values(a as Record<string, unknown>).reduce<number>((s, v) => s + (Number(v) || 0), 0) : 0;
    return employees.filter((e) => Number(e.basicSalary) > 0 || allowanceTotal(e.allowances) > 0);
  }

  async processMonthlyPayroll(companyId: string, month: string): Promise<{ queued: number }> {
    assertMonthStarted(month);
    const employees = await this.payableEmployees(companyId, month);

    if (!this.payrollQueue) {
      await this.calculateAllInline(companyId, employees, month);
      return { queued: employees.length };
    }

    for (const emp of employees) {
      await this.payrollQueue.add('process-employee-payroll', { companyId, employeeId: emp.id, month });
    }

    return { queued: employees.length };
  }

  // Used only by the nightly automation cron (ScheduledTasksService), which needs the
  // actual per-employee results (not just a queued count) to report what it did. Waits
  // on each queued job via Bull's job.finished() rather than duplicating the queue path.
  async processMonthlyPayrollAwaited(
    companyId: string,
    month: string,
  ): Promise<{ queued: number; results: PayrollResult[] }> {
    const employees = await this.payableEmployees(companyId, month);

    if (!this.payrollQueue) {
      return { queued: employees.length, results: await this.calculateAllInline(companyId, employees, month) };
    }

    const queue = this.payrollQueue;
    const jobs = await Promise.all(
      employees.map((emp) =>
        queue.add('process-employee-payroll', { companyId, employeeId: emp.id, month }),
      ),
    );

    const settled = await Promise.allSettled(jobs.map((job) => job.finished()));
    const results = settled
      .filter((r): r is PromiseFulfilledResult<PayrollResult> => r.status === 'fulfilled')
      .map((r) => r.value);

    return { queued: employees.length, results };
  }

  // Queue-less path: same per-employee calculation the Bull job runs, one at a
  // time; a failed employee is skipped like a failed job would be.
  private async calculateAllInline(companyId: string, employees: { id: string }[], month: string) {
    const results: PayrollResult[] = [];
    for (const emp of employees) {
      try {
        results.push(await this.calculateEmployeePayroll(companyId, emp.id, month));
      } catch {
        // matches the queued path, which drops rejected jobs from results
      }
    }
    return results;
  }

  async calculateEmployeePayroll(companyId: string, employeeId: string, month: string): Promise<PayrollResult> {
    const [employee, settings] = await Promise.all([
      this.prisma.employee.findFirst({ where: { id: employeeId, companyId } }),
      this.prisma.companyPayrollSettings.findUnique({ where: { companyId } }),
    ]);

    if (!employee) throw new NotFoundException(`Employee ${employeeId} not found`);
    assertMonthStarted(month);

    const workingDaysPerMonth = settings?.workingDaysPerMonth ?? 26;
    // In SSF: the employee's own choice, else the company setting.
    const ssfApplicable = employee.ssfEnrolled ?? settings?.ssfApplicable ?? true;
    const pitApplicable = settings?.pitApplicable ?? true;
    const empRate = Number(settings?.ssfEmployeeRate ?? 11);
    const emplRate = Number(settings?.ssfEmployerRate ?? 20);

    const [, bsMonth] = month.split('-').map(Number);
    const { startAd, endAd } = bsMonthRange(month);

    // Joined or left during the month: paid for the days they were employed.
    const monthDays = dayCount(startAd, endAd);
    const fromAd = employee.dateOfJoining && employee.dateOfJoining > startAd ? dayStart(employee.dateOfJoining) : startAd;
    const lastDay = employee.lastWorkingDate ? new Date(dayStart(employee.lastWorkingDate).getTime() + DAY) : endAd;
    const toAd = lastDay < endAd ? lastDay : endAd; // exclusive
    const payableDays = dayCount(fromAd, toAd);
    if (payableDays <= 0) throw new BadRequestException(`${employee.name} did not work in ${month} (check the joining / last working day)`);
    const factor = payableDays / monthDays;

    const attendance = await this.prisma.attendance.findMany({
      where: {
        employeeId,
        companyId,
        date: { gte: fromAd, lt: toAd },
      },
    });

    // Approved leave in this month, read from the requests (attendance only
    // says LEAVE): an unpaid type's days, and a paid type's days beyond the
    // balance, count as absence. Saturdays and holidays are not leave days;
    // a half-day leave is half a day (see core/utils/leave-days.ts).
    const leave = await this.prisma.leaveRequest.findMany({
      where: { employeeId, companyId, status: 'APPROVED', startDate: { lt: toAd }, endDate: { gte: fromAd } },
      include: { leaveType: { select: { isPaid: true } } },
    });
    const holidays = leave.length ? await holidayKeys(this.prisma, companyId, fromAd, toAd) : new Set<string>();
    let unpaidLeaveDays = 0;
    const halfLeaveDays = new Set<string>();
    for (const r of leave) {
      for (const d of leaveDays(r, holidays, r.leaveType.isPaid)) {
        if (d.date < fromAd || d.date >= toAd) continue;
        unpaidLeaveDays += d.unpaid;
        if (r.halfDay) halfLeaveDays.add(d.key);
      }
    }

    const absentDays = Math.round((attendance.filter((a) => a.status === 'ABSENT').length + unpaidLeaveDays) * 10) / 10;
    // A half-day LEAVE is already covered above (paid: nothing; unpaid: 0.5).
    const halfDays = attendance.filter((a) => a.status === 'HALF_DAY' && !halfLeaveDays.has(a.date.toISOString().slice(0, 10))).length;

    const fullBasic = Number(employee.basicSalary);
    const allowancesJson = (employee.allowances as Record<string, number>) ?? {};
    const fullAllowances = Object.values(allowancesJson).reduce((sum, v) => sum + Number(v), 0);
    const fullGross = fullBasic + fullAllowances;
    // This month's share (all of it unless they joined / left during it).
    const basicSalary = round2(fullBasic * factor);
    const grossSalary = round2(fullGross * factor);
    const allowances = round2(grossSalary - basicSalary);

    const perDaySalary = fullGross / workingDaysPerMonth;
    const absentDeduction = Number(((absentDays + halfDays * 0.5) * perDaySalary).toFixed(2));

    // Attendance-based salary deduction (opt-in) — for PRESENT days only, not
    // a replacement for the absent/half-day deduction above. Each employee is
    // judged against their OWN expected hours (their contracted hours if
    // PART_TIME, else the company's standard hours), so a part-timer's already
    // smaller basicSalary is prorated the same way a full-timer's is.
    let hoursShortfallDeduction = 0;
    let incompleteAttendanceDays = 0;
    if (settings?.attendanceDeductionEnabled) {
      const isPartTime = employee.employmentType === 'PART_TIME';
      const expectedHours = isPartTime
        ? (employee.contractedHoursPerDay != null ? Number(employee.contractedHoursPerDay) : null)
        : hoursBetween(settings?.standardStartTime, settings?.standardEndTime);

      if (expectedHours && expectedHours > 0) {
        const presentDays = attendance.filter((a) => a.status === 'PRESENT');
        let shortfallTotal = 0;
        for (const day of presentDays) {
          const actualHours = hoursBetween(day.checkInTime, day.checkOutTime);
          if (actualHours === null) {
            incompleteAttendanceDays += 1;
            continue;
          }
          const shortfall = Math.max(0, expectedHours - actualHours);
          if (shortfall > 0) shortfallTotal += perDaySalary * (shortfall / expectedHours);
        }
        hoursShortfallDeduction = Number(shortfallTotal.toFixed(2));
      }
    }

    const overtimeHoursTotal = attendance.reduce((sum, a) => sum + Number(a.overtimeHours ?? 0), 0);
    const overtimeRatePerHour = Number(settings?.overtimeRatePerHour ?? 0);
    const overtimeAmount = Number((overtimeHoursTotal * overtimeRatePerHour).toFixed(2));

    const ssf = ssfApplicable ? calculateSSF(basicSalary, empRate, emplRate) : { employee: 0, employer: 0 };

    // Dashain bonus (festival allowance, Labour Act 2074): one month's basic
    // salary, in proportion when they have served under a year by this month.
    const dashainMonthNum = getDashainMonthNumber(settings?.dashainBonusMonth ?? null);
    const isDashainBonus = !!(settings?.dashainBonusApplicable && dashainMonthNum && bsMonth === dashainMonthNum);
    const servedShare = employee.dateOfJoining ? Math.min(1, Math.max(0, dayCount(dayStart(employee.dateOfJoining), toAd) / 365)) : 1;
    const dashainBonus = isDashainBonus ? round2(fullBasic * servedShare) : 0;

    // Income tax, FY 2083/84 rules in @easy-books/shared (income-tax.ts): one
    // table for everyone; SSF employer share is income, both shares deductible
    // (capped); SSF contributors skip the 1% band; women get a 10% rebate.
    // The regular salary is projected over the year (this month's share of
    // it); one-off pay — bonus, overtime, less absences — is added once to
    // that year and taxed at the band it falls in.
    const fullSsf = ssfApplicable ? calculateSSF(fullBasic, empRate, emplRate) : { employee: 0, employer: 0 };
    const taxInput = {
      monthlyGross: fullGross,
      employeeRetirement: fullSsf.employee,
      employerRetirement: fullSsf.employer,
      ssfContributor: ssfApplicable,
      female: employee.gender === 'FEMALE',
    };
    const oneOff = dashainBonus + overtimeAmount - absentDeduction - hoursShortfallDeduction;
    const pit = pitApplicable
      ? Math.max(0, round2(monthlySalaryTax(taxInput) * factor + salaryTaxOnExtra(taxInput, oneOff)))
      : 0;

    const existing = await this.prisma.payroll.findUnique({ where: { employeeId_month: { employeeId, month } } });
    // A manual adjustment and a hold are decisions, not derived numbers — a
    // recalculation (re-run or the nightly automation) must keep both.
    const otherDeductions = Number(existing?.otherDeductions ?? 0);

    const netSalary = Number((grossSalary - absentDeduction - hoursShortfallDeduction - ssf.employee - pit + overtimeAmount + dashainBonus - otherDeductions).toFixed(2));

    const data = {
      basicSalary, allowances, grossSalary, absentDays, halfDays, absentDeduction,
      hoursShortfallDeduction, incompleteAttendanceDays,
      overtimeAmount, ssfEmployee: ssf.employee, ssfEmployer: ssf.employer, pit,
      netSalary, isDashainBonus, bonusAmount: dashainBonus,
      payableDays: factor < 1 ? payableDays : null, monthDays: factor < 1 ? monthDays : null,
      status: existing?.isOnHold ? ('ON_HOLD' as const) : ('PROCESSED' as const),
    };

    // A paid payroll is final — the accrual is already settled, so silently
    // recalculating it (e.g. a stale re-trigger) would corrupt closed books.
    if (existing?.status === 'PAID') {
      return this.toPayrollResult(employeeId, employee.name, month, data, dashainBonus);
    }

    await this.prisma.$transaction(async (tx) => {
      if (!existing) {
        // First time this employee/month is computed — create the row and
        // post its accrual (Salary Expense/SSF/Tax/Salary Payable) immediately,
        // same moment the monthly run computes it, no "Mark Paid" needed.
        const payroll = await tx.payroll.create({ data: { companyId, employeeId, month, ...data } });
        await this.ledgerPosting.postPayrollAccrualTx(tx, companyId, payroll.id);
      } else {
        // Recalculating before payment (e.g. attendance changed) — undo the
        // old accrual and post a fresh one with the corrected numbers.
        await tx.payroll.update({ where: { id: existing.id }, data });
        await this.ledgerPosting.reversePayrollAccrualTx(tx, companyId, existing.id);
        await this.ledgerPosting.postPayrollAccrualTx(tx, companyId, existing.id);
      }
    });

    return this.toPayrollResult(employeeId, employee.name, month, data, dashainBonus);
  }

  private toPayrollResult(
    employeeId: string,
    employeeName: string,
    month: string,
    data: { basicSalary: number; allowances: number; grossSalary: number; absentDays: number; halfDays: number; absentDeduction: number; hoursShortfallDeduction: number; incompleteAttendanceDays: number; overtimeAmount: number; ssfEmployee: number; ssfEmployer: number; pit: number; netSalary: number; isDashainBonus: boolean },
    dashainBonus: number,
  ): PayrollResult {
    return {
      employeeId,
      employeeName,
      month,
      basicSalary: data.basicSalary,
      allowances: data.allowances,
      grossSalary: data.grossSalary,
      absentDays: data.absentDays,
      halfDays: data.halfDays,
      absentDeduction: data.absentDeduction,
      hoursShortfallDeduction: data.hoursShortfallDeduction,
      incompleteAttendanceDays: data.incompleteAttendanceDays,
      overtimeAmount: data.overtimeAmount,
      ssfEmployee: data.ssfEmployee,
      ssfEmployer: data.ssfEmployer,
      pit: data.pit,
      dashainBonus,
      isDashainBonus: data.isDashainBonus,
      netSalary: data.netSalary,
    };
  }

  async getPayrollSummary(companyId: string, month: string) {
    const payrolls = await this.prisma.payroll.findMany({
      where: { companyId, month },
      include: { employee: { select: { name: true, employeeId: true, designation: true, department: true } } },
    });

    const summary = {
      totalBasic: payrolls.reduce((s, p) => s + Number(p.basicSalary), 0),
      totalAllowances: payrolls.reduce((s, p) => s + Number(p.allowances), 0),
      totalGross: payrolls.reduce((s, p) => s + Number(p.grossSalary), 0),
      totalSsfEmployee: payrolls.reduce((s, p) => s + Number(p.ssfEmployee), 0),
      totalSsfEmployer: payrolls.reduce((s, p) => s + Number(p.ssfEmployer), 0),
      totalPit: payrolls.reduce((s, p) => s + Number(p.pit), 0),
      totalNetSalary: payrolls.reduce((s, p) => s + Number(p.netSalary), 0),
      count: payrolls.length,
      onHoldCount: payrolls.filter((p) => p.isOnHold).length,
    };

    return { month, payrolls, summary };
  }

  private async findPayrollOrThrow(companyId: string, payrollId: string) {
    const payroll = await this.prisma.payroll.findFirst({ where: { id: payrollId, companyId } });
    if (!payroll) throw new NotFoundException('Payroll record not found');
    if (payroll.status === 'PAID') throw new BadRequestException('This payslip is already paid and can no longer be changed');
    return payroll;
  }

  // otherDeductions is the only manually-editable line item. Net pay changes,
  // so the accrual is reposted in the same transaction to keep Salary Payable
  // equal to what the payslip says is owed.
  async adjustPayroll(companyId: string, payrollId: string, otherDeductions: number) {
    if (typeof otherDeductions !== 'number' || !Number.isFinite(otherDeductions) || otherDeductions < 0) {
      throw new BadRequestException('Other deductions must be zero or a positive amount');
    }
    const payroll = await this.findPayrollOrThrow(companyId, payrollId);

    const dashainBonus = Number(payroll.bonusAmount);
    const netSalary = Number(
      (
        Number(payroll.grossSalary) -
        Number(payroll.absentDeduction) -
        Number(payroll.hoursShortfallDeduction) -
        Number(payroll.ssfEmployee) -
        Number(payroll.pit) +
        Number(payroll.overtimeAmount) +
        dashainBonus -
        otherDeductions
      ).toFixed(2),
    );
    if (netSalary < 0) throw new BadRequestException('Deductions cannot exceed the net salary');

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.payroll.update({ where: { id: payrollId }, data: { otherDeductions, netSalary } });
      await this.ledgerPosting.reversePayrollAccrualTx(tx, companyId, payrollId);
      await this.ledgerPosting.postPayrollAccrualTx(tx, companyId, payrollId);
      return updated;
    });
  }

  async setHold(companyId: string, payrollId: string, isOnHold: boolean, holdReason?: string) {
    await this.findPayrollOrThrow(companyId, payrollId);
    return this.prisma.payroll.update({
      where: { id: payrollId },
      data: { isOnHold, holdReason: isOnHold ? holdReason : null, status: isOnHold ? 'ON_HOLD' : 'PROCESSED' },
    });
  }

  // "Pay all": every worked-out, not-on-hold payslip of the month, from one place.
  async payMonth(companyId: string, month: string, pay: { paymentMethod?: string; bankAccountId?: string | null } = {}) {
    const rows = await this.prisma.payroll.findMany({ where: { companyId, month, status: 'PROCESSED', isOnHold: false }, select: { id: true, netSalary: true } });
    if (!rows.length) throw new BadRequestException(`Nothing to pay for ${month}`);
    let total = 0;
    for (const r of rows) {
      await this.markAsPaid(companyId, r.id, pay);
      total += Number(r.netSalary);
    }
    return { paid: rows.length, total: round2(total) };
  }

  // Pay one payslip from Cash or a bank (the only bank is used when none is chosen).
  async markAsPaid(companyId: string, payrollId: string, pay: { paymentMethod?: string; bankAccountId?: string | null } = {}) {
    const existing = await this.findPayrollOrThrow(companyId, payrollId);
    const method = parsePayMethod(pay.paymentMethod);
    if (existing.isOnHold) throw new BadRequestException('This salary is on hold — release the hold before paying');

    // The status flip is conditional so two clicks (or two tabs) can't both
    // pass the check above and post the settlement twice.
    const payroll = await this.prisma.$transaction(async (tx) => {
      const bankAccountId = method === 'CASH' ? null : await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, pay.bankAccountId, method);
      const claimed = await tx.payroll.updateMany({
        where: { id: payrollId, companyId, status: 'PROCESSED', isOnHold: false },
        data: { status: 'PAID', paidAt: new Date(), paymentMethod: method, bankAccountId },
      });
      if (claimed.count === 0) throw new BadRequestException('This payslip is already paid or on hold');
      await this.ledgerPosting.postPayrollSettlementTx(tx, companyId, payrollId);
      return tx.payroll.findUniqueOrThrow({ where: { id: payrollId } });
    });

    try {
      const employee = await this.prisma.employee.findUnique({ where: { id: payroll.employeeId }, select: { name: true } });
      await this.notifications.notifyRole(companyId, ['ADMIN', 'ACCOUNTANT'], {
        type: 'PAYROLL_PAID',
        title: 'Payroll paid',
        message: `Payroll for ${employee?.name ?? 'employee'} (${payroll.month}) marked as paid — Rs. ${payroll.netSalary}`,
        link: '/payroll',
        referenceType: 'PAYROLL',
        referenceId: payrollId,
      });
    } catch (err) {
      console.error('Notification dispatch failed:', (err as Error).message);
    }

    return payroll;
  }

  // Nepal Labour Act 2074: gratuity = (last basic salary / 12) × total months worked, min 3 years service
  async calculateGratuity(companyId: string, employeeId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    if (!employee.dateOfJoining) {
      return { eligible: false, reason: 'Date of joining not set', gratuityAmount: 0 };
    }

    const now = new Date();
    const joining = new Date(employee.dateOfJoining);
    const monthsWorked = (now.getFullYear() - joining.getFullYear()) * 12 + (now.getMonth() - joining.getMonth());
    const yearsWorked = monthsWorked / 12;

    if (yearsWorked < 3) {
      return {
        eligible: false,
        reason: `Minimum 3 years required. Current: ${yearsWorked.toFixed(1)} years`,
        gratuityAmount: 0,
        monthsWorked,
      };
    }

    const basicSalary = Number(employee.basicSalary);
    // Nepal Labour Act: half a month's salary per year of service = basicSalary × months / 24
    const monthlyAccrual = Number((basicSalary / 24).toFixed(2));
    const gratuityAmount = Number((monthlyAccrual * monthsWorked).toFixed(2));

    return {
      eligible: true,
      employeeName: employee.name,
      basicSalary,
      monthsWorked,
      yearsWorked: Number(yearsWorked.toFixed(2)),
      monthlyAccrual,
      gratuityAmount,
    };
  }
}

const DAY = 86_400_000;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const dayStart = (d: Date) => new Date(`${d.toISOString().slice(0, 10)}T00:00:00Z`);
// Whole days from `from` up to (not including) `to`.
const dayCount = (from: Date, to: Date) => Math.round((dayStart(to).getTime() - dayStart(from).getTime()) / DAY);

// A BS date as its AD calendar day at UTC midnight (how dates are stored).
// bsToAd gives local midnight, so read the local calendar day — the same on a
// Nepal-time machine and on a UTC server.
function bsDay(bs: string) {
  const d = bsToAd(bs);
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

// "2083-08" → its AD days: [startAd, endAd) (endAd = the next month's 1st).
export function bsMonthRange(month: string) {
  const [bsYear, bsMonth] = month.split('-').map(Number);
  const nextYear = bsMonth === 12 ? bsYear + 1 : bsYear;
  const nextMonth = bsMonth === 12 ? 1 : bsMonth + 1;
  return {
    startAd: bsDay(`${bsYear}-${String(bsMonth).padStart(2, '0')}-01`),
    endAd: bsDay(`${nextYear}-${String(nextMonth).padStart(2, '0')}-01`),
  };
}

// A month that has not started yet can't be paid.
function assertMonthStarted(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException('Month must look like 2083-08');
  const { startAd } = bsMonthRange(month);
  if (startAd.toISOString().slice(0, 10) > nepalToday()) throw new BadRequestException(`Payroll for ${month} can't be run before the month starts`);
}

function parsePayMethod(raw: unknown): string {
  const method = typeof raw === 'string' && raw ? raw : 'CASH';
  if (!['CASH', 'BANK_TRANSFER', 'CHEQUE', 'QR'].includes(method)) throw new BadRequestException('Pay by CASH, BANK_TRANSFER, CHEQUE or QR');
  return method === 'CHEQUE' ? 'BANK_TRANSFER' : method; // a salary cheque is taken as bank money
}
