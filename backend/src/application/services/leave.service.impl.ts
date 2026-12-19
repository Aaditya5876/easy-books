import { Injectable, NotFoundException, BadRequestException, ForbiddenException, ConflictException } from '@nestjs/common';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { NotificationServiceImpl } from './notification.service.impl';
import { resolveLinkedEmployee } from './self-service-employee.util';
import { adToBs } from '@easy-books/shared';
import { holidayKeys, leaveDays, sumWeight, LeaveDay } from '../../../core/utils/leave-days';
import { nepalToday } from '../../../core/utils/bills-due';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

// Nepal fiscal year: Shrawan (month 4) to Ashadh (month 3 of next year)
export function getFiscalYear(adDate: Date): string {
  const bsDateStr = adToBs(adDate);
  const bsYear = parseInt(bsDateStr.split('-')[0]);
  const bsMonth = parseInt(bsDateStr.split('-')[1]);
  const fy = bsMonth >= 4 ? bsYear : bsYear - 1;
  return `${fy}-${String(fy + 1).slice(-2)}`;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const r1 = (n: number) => Math.round(n * 10) / 10;

function parseDay(value: unknown, label: string): Date {
  const s = String(value ?? '').slice(0, 10);
  const d = new Date(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime())) throw new BadRequestException(`Choose a valid ${label}`);
  return d;
}

// attachments: medical certificate or other proof — this company's uploads, kept on the request only (private).
type RequestInput = { employeeId: string; leaveTypeId: string; startDate: string; endDate: string; reason?: string; halfDay?: boolean; attachments?: unknown };

@Injectable()
export class LeaveServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationServiceImpl,
  ) {}

  // ─── Self-service (any authenticated employee) ─────────────────────────────

  // A STAFF login without the HR tag may only look at their own leave record.
  async assertOwnUnlessHr(user: { role?: string; email?: string; tags?: string[] } | undefined, companyId: string, employeeId: string) {
    if (!user || user.role !== 'STAFF' || (user.tags ?? []).includes('HR')) return;
    const own = user.email ? await resolveLinkedEmployee(this.prisma, companyId, user.email) : null;
    if (!own || own.id !== employeeId) throw new ForbiddenException("You can only see your own leave");
  }

  async getSelfContext(companyId: string, email: string) {
    const employee = await resolveLinkedEmployee(this.prisma, companyId, email);
    if (!employee) return { linked: false, employeeName: null, fiscalYear: null, balances: [] };
    const fiscalYear = getFiscalYear(new Date());
    const balances = await this.getBalances(employee.id, companyId, fiscalYear);
    return { linked: true, employeeName: employee.name, fiscalYear, balances };
  }

  async findSelfRequests(companyId: string, email: string) {
    const employee = await resolveLinkedEmployee(this.prisma, companyId, email);
    if (!employee) return [];
    return this.findRequests(companyId, { employeeId: employee.id });
  }

  private async selfEmployee(companyId: string, email: string) {
    const employee = await resolveLinkedEmployee(this.prisma, companyId, email);
    if (!employee) {
      throw new NotFoundException(
        'No employee record is linked to your account — ask an admin to set your employee email to match your login email.',
      );
    }
    return employee;
  }

  async createSelfRequest(companyId: string, email: string, data: Omit<RequestInput, 'employeeId'>) {
    const employee = await this.selfEmployee(companyId, email);
    return this.createRequest(companyId, { ...data, employeeId: employee.id });
  }

  async previewSelf(companyId: string, email: string, data: Omit<RequestInput, 'employeeId'>) {
    const employee = await this.selfEmployee(companyId, email);
    return this.preview(companyId, { ...data, employeeId: employee.id });
  }

  // An employee may withdraw a request still waiting, or an approved leave
  // that hasn't started. Once it has started (or been taken), only HR / an
  // admin can cancel it — otherwise days taken would come back to the balance.
  async cancelSelfRequest(id: string, companyId: string, email: string) {
    const employee = await resolveLinkedEmployee(this.prisma, companyId, email);
    if (!employee) throw new NotFoundException('No employee record is linked to your account');

    const req = await this.prisma.leaveRequest.findFirst({ where: { id, companyId } });
    if (!req) throw new NotFoundException('Leave request not found');
    if (req.employeeId !== employee.id) throw new ForbiddenException('You can only cancel your own leave requests');
    if (req.status === 'APPROVED' && ymd(req.startDate) <= nepalToday()) {
      throw new BadRequestException('This leave has already started — ask HR or an admin to cancel it.');
    }
    return this.cancelRequest(id, companyId);
  }

  // ─── Holidays ─────────────────────────────────────────────────────────────────

  async listHolidays(companyId: string, year?: string) {
    const where: Prisma.HolidayWhereInput = { companyId };
    if (year && /^\d{4}$/.test(year)) where.date = { gte: new Date(`${year}-01-01T00:00:00Z`), lte: new Date(`${year}-12-31T00:00:00Z`) };
    const rows = await this.prisma.holiday.findMany({ where, orderBy: { date: 'asc' } });
    return rows.map((h) => ({ ...h, dateBs: adToBs(h.date) }));
  }

  async createHoliday(companyId: string, data: { date?: string; name?: string }) {
    const date = parseDay(data.date, 'date');
    const name = String(data.name ?? '').trim();
    if (!name) throw new BadRequestException('Give the holiday a name (e.g. Dashain)');
    try {
      const h = await this.prisma.holiday.create({ data: { companyId, date, name } });
      return { ...h, dateBs: adToBs(h.date) };
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException(`${ymd(date)} is already a holiday`);
      throw e;
    }
  }

  async removeHoliday(id: string, companyId: string) {
    const h = await this.prisma.holiday.findFirst({ where: { id, companyId } });
    if (!h) throw new NotFoundException('Holiday not found');
    return this.prisma.holiday.delete({ where: { id } });
  }

  // ─── Leave Types ─────────────────────────────────────────────────────────────

  async findAllTypes(companyId: string) {
    return this.prisma.leaveType.findMany({ where: { companyId }, orderBy: { name: 'asc' } });
  }

  private typeData(data: { name?: unknown; daysPerYear?: unknown; isPaid?: unknown }, partial: boolean) {
    const out: { name?: string; daysPerYear?: number; isPaid?: boolean } = {};
    if (data.name !== undefined || !partial) {
      const name = typeof data.name === 'string' ? data.name.trim() : '';
      if (!name) throw new BadRequestException('Leave type name is required');
      out.name = name;
    }
    if (data.daysPerYear !== undefined || !partial) {
      const days = Number(data.daysPerYear ?? 0);
      if (!Number.isFinite(days) || days < 0 || days > 366) throw new BadRequestException('Days per year must be between 0 and 366');
      if (Math.round(days * 2) !== days * 2) throw new BadRequestException('Days per year must be whole or half days');
      out.daysPerYear = days;
    }
    if (data.isPaid !== undefined) out.isPaid = !!data.isPaid;
    return out;
  }

  private async saveType(op: () => Promise<unknown>) {
    try {
      return await op();
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('A leave type with this name already exists');
      throw e;
    }
  }

  async createType(companyId: string, data: { name: string; daysPerYear: number; isPaid?: boolean }) {
    const clean = this.typeData(data, false);
    return this.saveType(() => this.prisma.leaveType.create({
      data: { companyId, name: clean.name!, daysPerYear: clean.daysPerYear!, isPaid: clean.isPaid ?? true },
    }));
  }

  // A new days-per-year applies to this year's (and later) balances that
  // still follow the type — not to one an admin set by hand. Days used and
  // days carried over stay.
  async updateType(id: string, companyId: string, data: any) {
    const type = await this.prisma.leaveType.findFirst({ where: { id, companyId } });
    if (!type) throw new NotFoundException('Leave type not found');
    const clean = this.typeData(data, true);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.leaveType.update({ where: { id }, data: clean }).catch((e) => {
        if ((e as { code?: string }).code === 'P2002') throw new ConflictException('A leave type with this name already exists');
        throw e;
      });
      const oldDays = Number(type.daysPerYear);
      if (clean.daysPerYear !== undefined && clean.daysPerYear !== oldDays) {
        const thisYear = getFiscalYear(new Date());
        const balances = await tx.leaveBalance.findMany({ where: { companyId, leaveTypeId: id, fiscalYear: { gte: thisYear } } });
        for (const b of balances) {
          const carried = Number(b.carriedDays);
          if (Math.abs(Number(b.totalDays) - (oldDays + carried)) > 0.01) continue; // set by hand
          const total = clean.daysPerYear + carried;
          await tx.leaveBalance.update({ where: { id: b.id }, data: { totalDays: total, remainingDays: r1(total - Number(b.usedDays)) } });
        }
      }
      return updated;
    });
  }

  async removeType(id: string, companyId: string) {
    const type = await this.prisma.leaveType.findFirst({ where: { id, companyId } });
    if (!type) throw new NotFoundException('Leave type not found');
    const used = await this.prisma.leaveRequest.count({ where: { companyId, leaveTypeId: id } });
    if (used > 0) throw new BadRequestException(`"${type.name}" has ${used} leave request(s), so it can't be deleted.`);
    return this.prisma.$transaction(async (tx) => {
      await tx.leaveBalance.deleteMany({ where: { companyId, leaveTypeId: id } });
      return tx.leaveType.delete({ where: { id } });
    });
  }

  // ─── Leave Balances ──────────────────────────────────────────────────────────

  // A leave type's days per year is every employee's default allowance; the
  // balance row is created the first time it's needed. Types with 0 days per
  // year (e.g. unpaid leave) have no allowance and no limit.
  private async ensureBalance(db: Db, companyId: string, employeeId: string, leaveTypeId: string, fiscalYear: string) {
    const key = { employeeId_leaveTypeId_fiscalYear: { employeeId, leaveTypeId, fiscalYear } };
    const existing = await db.leaveBalance.findUnique({ where: key });
    if (existing) return existing;
    const type = await db.leaveType.findFirst({ where: { id: leaveTypeId, companyId } });
    if (!type || Number(type.daysPerYear) <= 0) return null;
    return db.leaveBalance.upsert({
      where: key,
      create: { companyId, employeeId, leaveTypeId, fiscalYear, totalDays: type.daysPerYear, usedDays: 0, remainingDays: type.daysPerYear },
      update: {},
    });
  }

  async getBalances(employeeId: string, companyId: string, fiscalYear?: string) {
    const employee = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId } });
    if (!employee) throw new NotFoundException('Employee not found');
    const fy = fiscalYear || getFiscalYear(new Date());

    const types = await this.prisma.leaveType.findMany({ where: { companyId } });
    for (const t of types) await this.ensureBalance(this.prisma, companyId, employeeId, t.id, fy);

    return this.prisma.leaveBalance.findMany({
      where: { employeeId, fiscalYear: fy },
      include: { leaveType: true },
      orderBy: { leaveType: { name: 'asc' } },
    });
  }

  async allocateLeave(companyId: string, employeeId: string, leaveTypeId: string, fiscalYear: string, totalDays: number) {
    const [employee, leaveType] = await Promise.all([
      this.prisma.employee.findFirst({ where: { id: employeeId, companyId } }),
      this.prisma.leaveType.findFirst({ where: { id: leaveTypeId, companyId } }),
    ]);
    if (!employee) throw new NotFoundException('Employee not found');
    if (!leaveType) throw new NotFoundException('Leave type not found');

    const existing = await this.prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_fiscalYear: { employeeId, leaveTypeId, fiscalYear } },
    });

    if (existing) {
      const usedDays = Number(existing.usedDays);
      return this.prisma.leaveBalance.update({
        where: { id: existing.id },
        data: { totalDays, remainingDays: Math.max(0, totalDays - usedDays) },
      });
    }

    return this.prisma.leaveBalance.create({
      data: { companyId, employeeId, leaveTypeId, fiscalYear, totalDays, usedDays: 0, remainingDays: totalDays },
    });
  }

  // Year-end: what is left of last year is ADDED to the new year's allowance.
  // Runs once per year — a second run would hand out the same days again.
  async carryoverLeave(companyId: string, fromFiscalYear: string, toFiscalYear: string) {
    if (!/^\d{4}-\d{2}$/.test(fromFiscalYear ?? '') || !/^\d{4}-\d{2}$/.test(toFiscalYear ?? '')) {
      throw new BadRequestException('Fiscal years look like 2082-83');
    }
    if (Number(toFiscalYear.slice(0, 4)) !== Number(fromFiscalYear.slice(0, 4)) + 1) {
      throw new BadRequestException(`Carry over from ${fromFiscalYear} goes into the next year, not ${toFiscalYear}`);
    }
    const done = await this.prisma.leaveCarryover.findUnique({ where: { companyId_fromFiscalYear: { companyId, fromFiscalYear } } });
    if (done) throw new BadRequestException(`Leave left from ${fromFiscalYear} was already carried over on ${ymd(done.createdAt)}.`);

    const employees = await this.prisma.employee.findMany({ where: { companyId, status: 'ACTIVE', deletedAt: null }, select: { id: true } });
    let carried = 0;
    await this.prisma.$transaction(async (tx) => {
      await tx.leaveCarryover.create({ data: { companyId, fromFiscalYear, toFiscalYear } });
      const from = await tx.leaveBalance.findMany({
        where: { companyId, fiscalYear: fromFiscalYear, employeeId: { in: employees.map((e) => e.id) }, remainingDays: { gt: 0 } },
      });
      for (const b of from) {
        const days = Number(b.remainingDays);
        const to = await this.ensureBalance(tx, companyId, b.employeeId, b.leaveTypeId, toFiscalYear);
        if (to) {
          await tx.leaveBalance.update({
            where: { id: to.id },
            data: { carriedDays: { increment: days }, totalDays: { increment: days }, remainingDays: { increment: days } },
          });
        } else {
          await tx.leaveBalance.create({
            data: { companyId, employeeId: b.employeeId, leaveTypeId: b.leaveTypeId, fiscalYear: toFiscalYear, totalDays: days, usedDays: 0, remainingDays: days, carriedDays: days },
          });
        }
        carried++;
      }
    });
    return { carried, message: `Carried over leave balances for ${employees.length} employees from ${fromFiscalYear} to ${toFiscalYear}` };
  }

  // ─── Leave Requests ───────────────────────────────────────────────────────────

  async findRequests(companyId: string, filters?: { employeeId?: string; status?: string }) {
    return this.prisma.leaveRequest.findMany({
      where: {
        companyId,
        ...(filters?.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters?.status ? { status: filters.status as any } : {}),
      },
      include: {
        employee: { select: { name: true, employeeId: true, department: true } },
        leaveType: { select: { name: true, isPaid: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findRequestById(id: string, companyId: string) {
    const req = await this.prisma.leaveRequest.findFirst({
      where: { id, companyId },
      include: { employee: true, leaveType: true },
    });
    if (!req) throw new NotFoundException('Leave request not found');
    return req;
  }

  // What the balance can cover: paid days, and the rest without pay.
  // Requests still waiting take their paid days first (same type, same year).
  private async split(db: Db, companyId: string, employeeId: string, type: { id: string; name: string; isPaid: boolean },
    fiscalYear: string, totalDays: number, opts: { excludeId?: string; approvedOnly?: boolean } = {}) {
    const balance = await this.ensureBalance(db, companyId, employeeId, type.id, fiscalYear);
    if (!balance) return { balance, available: null as number | null, paidDays: type.isPaid ? totalDays : 0, unpaidDays: type.isPaid ? 0 : totalDays };
    let held = 0;
    if (!opts.approvedOnly) {
      const pending = await db.leaveRequest.findMany({
        where: { employeeId, leaveTypeId: type.id, status: 'PENDING', ...(opts.excludeId ? { NOT: { id: opts.excludeId } } : {}) },
        select: { startDate: true, totalDays: true, unpaidDays: true },
      });
      held = pending.filter((p) => getFiscalYear(p.startDate) === fiscalYear)
        .reduce((s, p) => s + Number(p.totalDays) - (type.isPaid ? Number(p.unpaidDays) : 0), 0);
    }
    const available = Math.max(0, r1(Number(balance.remainingDays) - held));
    if (!type.isPaid) {
      // An unpaid type with an allowance (e.g. 30 days unpaid a year) is a limit, not pay.
      if (totalDays > available) throw new BadRequestException(`Not enough ${type.name} left: ${available} day(s) available, ${totalDays} requested`);
      return { balance, available, paidDays: 0, unpaidDays: totalDays };
    }
    const paidDays = Math.min(totalDays, available);
    return { balance, available, paidDays, unpaidDays: r1(totalDays - paidDays) };
  }

  // Everything a request is checked against, before it is saved or approved.
  private async plan(db: Db, companyId: string, data: RequestInput, opts: { excludeId?: string; approvedOnly?: boolean } = {}) {
    const start = parseDay(data.startDate, 'start date');
    const end = parseDay(data.endDate, 'end date');
    if (end < start) throw new BadRequestException('End date must be on or after the start date');
    const halfDay = !!data.halfDay;
    if (halfDay && end.getTime() !== start.getTime()) throw new BadRequestException('A half-day leave is for one day — make the start and end the same day');

    const employee = await db.employee.findFirst({ where: { id: data.employeeId, companyId, deletedAt: null } });
    if (!employee) throw new NotFoundException('Employee not found');
    if (employee.dateOfJoining && ymd(start) < ymd(employee.dateOfJoining)) {
      throw new BadRequestException(`${employee.name} joined on ${ymd(employee.dateOfJoining)} — no leave before that`);
    }
    if (employee.lastWorkingDate && ymd(end) > ymd(employee.lastWorkingDate)) {
      throw new BadRequestException(`${employee.name}'s last working day is ${ymd(employee.lastWorkingDate)} — no leave after that`);
    }
    const type = await db.leaveType.findFirst({ where: { id: data.leaveTypeId, companyId } });
    if (!type) throw new NotFoundException('Leave type not found');

    const holidays = await holidayKeys(db, companyId, start, end);
    const days = leaveDays({ startDate: start, endDate: end, halfDay }, holidays, true);
    const totalDays = sumWeight(days);
    if (totalDays <= 0) {
      throw new BadRequestException(start.getTime() === end.getTime()
        ? `${ymd(start)} is a Saturday or a holiday — not a working day, so no leave is needed.`
        : 'Every day in this leave is a Saturday or a holiday — no working days to take off.');
    }

    // A full day off can't be on a day the person was at work.
    if (!halfDay) {
      const present = await db.attendance.findFirst({
        where: { employeeId: employee.id, date: { in: days.map((d) => d.date) }, status: 'PRESENT' },
        orderBy: { date: 'asc' },
      });
      if (present) throw new BadRequestException(`${employee.name} was present on ${ymd(present.date)} — change that day's attendance first, or leave it out of the leave.`);
    }

    const fiscalYear = getFiscalYear(start);
    const split = await this.split(db, companyId, employee.id, type, fiscalYear, totalDays, opts);
    return { start, end, halfDay, employee, type, days, totalDays, fiscalYear, ...split };
  }

  // The form shows this before sending: "3 paid + 2 unpaid".
  async preview(companyId: string, data: RequestInput) {
    const p = await this.plan(this.prisma, companyId, data);
    return { totalDays: p.totalDays, paidDays: p.paidDays, unpaidDays: p.unpaidDays, available: p.available, isPaidType: p.type.isPaid, fiscalYear: p.fiscalYear, days: p.days.map((d) => d.key) };
  }

  async createRequest(companyId: string, data: RequestInput) {
    const files = billAttachmentUrls(companyId, data.attachments);
    const p = await this.plan(this.prisma, companyId, data);

    const overlap = await this.prisma.leaveRequest.findFirst({
      where: {
        employeeId: p.employee.id,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: p.end },
        endDate: { gte: p.start },
      },
    });
    if (overlap) throw new BadRequestException('Leave request overlaps with an existing request');

    const created = await this.prisma.leaveRequest.create({
      data: {
        companyId,
        employeeId: p.employee.id,
        leaveTypeId: p.type.id,
        startDate: p.start,
        endDate: p.end,
        totalDays: p.totalDays,
        halfDay: p.halfDay,
        unpaidDays: p.type.isPaid ? p.unpaidDays : 0,
        reason: data.reason,
        ...(files.length ? { attachments: files } : {}),
        status: 'PENDING',
      },
    });

    try {
      const unpaid = p.type.isPaid && p.unpaidDays > 0 ? `, ${p.unpaidDays} unpaid` : '';
      await this.notifications.notifyRole(companyId, ['ADMIN', 'ACCOUNTANT'], {
        type: 'LEAVE_REQUEST',
        title: 'New leave request',
        message: `${p.employee.name} requested ${p.totalDays} day(s) leave${unpaid} (${ymd(p.start)} to ${ymd(p.end)})`,
        referenceType: 'LEAVE_REQUEST',
        referenceId: created.id,
      });
    } catch (err) {
      console.error('Notification dispatch failed:', (err as Error).message);
    }

    return created;
  }

  // A leave that changes pay (unpaid days, or replacing an absence) can't
  // land in a month whose salary is already paid — the payslip is final.
  private async assertPayrollOpen(tx: Tx, companyId: string, employeeId: string, days: LeaveDay[], action: string) {
    const affected = new Set(days.filter((d) => d.unpaid > 0).map((d) => d.key));
    const marked = await tx.attendance.findMany({
      where: { employeeId, date: { in: days.map((d) => d.date) }, status: { in: ['ABSENT', 'HALF_DAY'] } },
      select: { date: true },
    });
    for (const m of marked) affected.add(ymd(m.date));
    const months = [...new Set([...affected].map((k) => adToBs(new Date(`${k}T00:00:00Z`)).slice(0, 7)))];
    if (!months.length) return;
    const paid = await tx.payroll.findFirst({ where: { companyId, employeeId, month: { in: months }, status: 'PAID' }, select: { month: true } });
    if (paid) {
      throw new BadRequestException(`Salary for ${paid.month} is already paid, and this leave would change it. It can't be ${action} now — adjust it in a later month's salary instead.`);
    }
  }

  // Charged to the balance: the paid days (an unpaid type with an allowance: all of them).
  private charged(req: { totalDays: unknown; unpaidDays: unknown }, isPaidType: boolean) {
    return r1(Number(req.totalDays) - (isPaidType ? Number(req.unpaidDays) : 0));
  }

  async approveRequest(id: string, companyId: string, approvedBy: string) {
    const req = await this.prisma.leaveRequest.findFirst({ where: { id, companyId }, include: { leaveType: true } });
    if (!req) throw new NotFoundException('Leave request not found');
    if (req.status !== 'PENDING') throw new BadRequestException('Only pending requests can be approved');

    await this.prisma.$transaction(async (tx) => {
      // Conditional flip: two approvers clicking at once can't both deduct.
      const claimed = await tx.leaveRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'APPROVED', approvedBy, approvedAt: new Date() },
      });
      if (claimed.count === 0) throw new BadRequestException('Only pending requests can be approved');

      // Re-checked now: the balance may have changed since it was asked for.
      const p = await this.plan(tx, companyId, {
        employeeId: req.employeeId, leaveTypeId: req.leaveTypeId,
        startDate: ymd(req.startDate), endDate: ymd(req.endDate), halfDay: req.halfDay,
      }, { approvedOnly: true });
      const unpaidDays = p.type.isPaid ? p.unpaidDays : 0;
      const days = leaveDays({ startDate: p.start, endDate: p.end, halfDay: p.halfDay, unpaidDays }, await holidayKeys(tx, companyId, p.start, p.end), p.type.isPaid);
      await this.assertPayrollOpen(tx, companyId, req.employeeId, days, 'approved');

      await tx.leaveRequest.update({ where: { id }, data: { totalDays: p.totalDays, unpaidDays } });
      const charge = this.charged({ totalDays: p.totalDays, unpaidDays }, p.type.isPaid);
      if (p.balance && charge > 0) {
        const newUsed = r1(Number(p.balance.usedDays) + charge);
        await tx.leaveBalance.update({
          where: { id: p.balance.id },
          data: { usedDays: newUsed, remainingDays: r1(Number(p.balance.totalDays) - newUsed) },
        });
      }

      // Approved days appear in staff attendance as LEAVE (a half day as
      // HALF_DAY, still checked in for the other half); payroll reads the
      // unpaid days from the request itself.
      const note = `${req.leaveType.name}${p.halfDay ? ' (half-day leave)' : ''}${!p.type.isPaid ? ' (unpaid)' : unpaidDays > 0 ? ` (${unpaidDays} day(s) unpaid)` : ''}`;
      for (const d of days) {
        await tx.attendance.upsert({
          where: { employeeId_date: { employeeId: req.employeeId, date: d.date } },
          create: { companyId, employeeId: req.employeeId, date: d.date, status: p.halfDay ? 'HALF_DAY' : 'LEAVE', notes: note },
          update: p.halfDay ? { status: 'HALF_DAY', notes: note } : { status: 'LEAVE', notes: note, checkInTime: null, checkOutTime: null },
        });
      }
    });

    return this.prisma.leaveRequest.findFirst({ where: { id } });
  }

  async rejectRequest(id: string, companyId: string, approvedBy: string) {
    const req = await this.prisma.leaveRequest.findFirst({ where: { id, companyId } });
    if (!req) throw new NotFoundException('Leave request not found');
    if (req.status !== 'PENDING') throw new BadRequestException('Only pending requests can be rejected');

    return this.prisma.leaveRequest.update({
      where: { id },
      data: { status: 'REJECTED', approvedBy, approvedAt: new Date() },
    });
  }

  async cancelRequest(id: string, companyId: string) {
    const req = await this.prisma.leaveRequest.findFirst({ where: { id, companyId }, include: { leaveType: true } });
    if (!req) throw new NotFoundException('Leave request not found');
    if (!['PENDING', 'APPROVED'].includes(req.status)) {
      throw new BadRequestException('Only pending or approved requests can be cancelled');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.leaveRequest.update({ where: { id }, data: { status: 'CANCELLED' } });
      if (req.status !== 'APPROVED') return;

      const holidays = await holidayKeys(tx, companyId, req.startDate, req.endDate);
      const days = leaveDays(req, holidays, req.leaveType.isPaid);
      // Unpaid leave already deducted from a paid salary can't be undone here.
      const unpaid = days.filter((d) => d.unpaid > 0);
      if (unpaid.length) {
        const months = [...new Set(unpaid.map((d) => adToBs(d.date).slice(0, 7)))];
        const paid = await tx.payroll.findFirst({ where: { companyId, employeeId: req.employeeId, month: { in: months }, status: 'PAID' }, select: { month: true } });
        if (paid) throw new BadRequestException(`Salary for ${paid.month} is already paid with this leave's unpaid days deducted — it can't be cancelled now. Adjust it in a later month's salary instead.`);
      }

      // The leave's own attendance goes; a half day worked keeps its check-in.
      for (const d of days) {
        const row = await tx.attendance.findUnique({ where: { employeeId_date: { employeeId: req.employeeId, date: d.date } } });
        if (!row || (row.status !== 'LEAVE' && row.status !== 'HALF_DAY')) continue;
        if (row.status === 'HALF_DAY' && row.checkInTime) {
          await tx.attendance.update({ where: { id: row.id }, data: { status: 'PRESENT', notes: null } });
        } else {
          await tx.attendance.delete({ where: { id: row.id } });
        }
      }

      const fiscalYear = getFiscalYear(req.startDate);
      const balance = await tx.leaveBalance.findUnique({
        where: { employeeId_leaveTypeId_fiscalYear: { employeeId: req.employeeId, leaveTypeId: req.leaveTypeId, fiscalYear } },
      });
      if (balance) {
        const newUsed = Math.max(0, r1(Number(balance.usedDays) - this.charged(req, req.leaveType.isPaid)));
        await tx.leaveBalance.update({
          where: { id: balance.id },
          data: { usedDays: newUsed, remainingDays: r1(Number(balance.totalDays) - newUsed) },
        });
      }
    });
  }
}
