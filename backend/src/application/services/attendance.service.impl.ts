import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { nepalToday } from '../../../core/utils/bills-due';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { CreateAttendanceDTO, UpdateAttendanceDTO } from '@easy-books/shared';
import { getSelfAttendanceToday, markSelfAttendance } from './self-attendance.util';

@Injectable()
export class AttendanceServiceImpl {
  constructor(private readonly prisma: PrismaService) {}

  async selfToday(companyId: string, email: string) {
    return getSelfAttendanceToday(this.prisma, companyId, email);
  }

  async selfMark(companyId: string, email: string, action: 'IN' | 'OUT') {
    return markSelfAttendance(this.prisma, companyId, email, action);
  }

  async findAll(companyId: string, employeeId?: string) {
    const rows = await this.prisma.attendance.findMany({
      where: { companyId, ...(employeeId ? { employeeId } : {}) },
      orderBy: { createdAt: 'desc' },
      include: { employee: { select: { name: true } } },
    });
    // The Staff Attendance table shows employeeName — it was never sent, so
    // the column always rendered blank.
    return rows.map(({ employee, ...row }) => ({ ...row, employeeName: employee?.name ?? null }));
  }

  async findOne(id: string, companyId: string) {
    return this.prisma.attendance.findFirst({ where: { id, companyId } });
  }

  async create(dto: CreateAttendanceDTO) {
    const employee = await this.prisma.employee.findFirst({ where: { id: dto.employeeId, companyId: dto.companyId, deletedAt: null } });
    if (!employee) throw new NotFoundException('Employee not found');
    const date = new Date(dto.date);
    assertWorkingDay(employee, date);
    return this.prisma.attendance.upsert({
      where: { employeeId_date: { employeeId: dto.employeeId, date } },
      create: { ...dto, date } as any,
      update: { ...dto, date } as any,
    });
  }

  async update(id: string, companyId: string, dto: UpdateAttendanceDTO) {
    const existing = await this.prisma.attendance.findFirst({ where: { id, companyId }, include: { employee: true } });
    if (!existing) throw new NotFoundException('Attendance record not found');
    const date = (dto as { date?: string }).date ? new Date((dto as { date: string }).date) : existing.date;
    assertWorkingDay(existing.employee, date);
    return this.prisma.attendance.update({ where: { id }, data: { ...dto, ...((dto as { date?: string }).date ? { date } : {}) } as any });
  }

  async remove(id: string, companyId: string) {
    const existing = await this.prisma.attendance.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('Attendance record not found');
    return this.prisma.attendance.delete({ where: { id } });
  }

  // Read-only aggregate for reporting dashboards (e.g. school ops report) —
  // callers should use this instead of querying the Attendance table directly.
  async getStatusBreakdown(companyId: string, since: Date) {
    return this.prisma.attendance.groupBy({
      by: ['status'],
      where: { companyId, date: { gte: since } },
      _count: true,
    });
  }
}

// Attendance only for days the person actually worked here: not in the
// future, not before joining, not after their last working day (it drives
// absent-day salary deductions).
function assertWorkingDay(employee: { name: string; dateOfJoining: Date | null; lastWorkingDate: Date | null; deletedAt?: Date | null }, date: Date) {
  if (Number.isNaN(date.getTime())) throw new BadRequestException('Choose a valid date');
  if (employee.deletedAt) throw new NotFoundException('Employee not found');
  const day = date.toISOString().slice(0, 10);
  if (day > nepalToday()) throw new BadRequestException("Attendance can't be marked for a future date");
  if (employee.dateOfJoining && day < employee.dateOfJoining.toISOString().slice(0, 10)) {
    throw new BadRequestException(`${employee.name} joined on ${employee.dateOfJoining.toISOString().slice(0, 10)} — no attendance before that`);
  }
  if (employee.lastWorkingDate && day > employee.lastWorkingDate.toISOString().slice(0, 10)) {
    throw new BadRequestException(`${employee.name}'s last working day was ${employee.lastWorkingDate.toISOString().slice(0, 10)}`);
  }
}
