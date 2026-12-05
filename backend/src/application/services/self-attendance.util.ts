import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { resolveLinkedEmployee } from './self-service-employee.util';

// Shared by AuthServiceImpl (unauthenticated login-page quick action) and
// AttendanceServiceImpl (authenticated in-app "My Attendance" page) so both
// entry points mark attendance identically. See self-service-employee.util.ts
// for how a logged-in User is mapped to their Employee record.

// Always Nepal time: the server's own clock is UTC on Vercel, which would
// record a 9:00 check-in as 03:15 and put pre-5:45am check-ins on yesterday.
const TZ = 'Asia/Kathmandu';

function todayDateOnly(): Date {
  return new Date(new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()));
}

function nowTime(): string {
  return new Date().toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
}

export async function getSelfAttendanceToday(prisma: PrismaService, companyId: string, email: string) {
  const employee = await resolveLinkedEmployee(prisma, companyId, email);
  if (!employee) return { linked: false, employeeName: null, record: null };
  const date = todayDateOnly();
  const record = await prisma.attendance.findUnique({ where: { employeeId_date: { employeeId: employee.id, date } } });
  return { linked: true, employeeName: employee.name, record };
}

export async function markSelfAttendance(prisma: PrismaService, companyId: string, email: string, action: 'IN' | 'OUT') {
  const employee = await resolveLinkedEmployee(prisma, companyId, email);
  if (!employee) {
    throw new NotFoundException(
      'No employee record is linked to your account — ask an admin to set your employee email to match your login email.',
    );
  }

  const date = todayDateOnly();
  const time = nowTime();
  const existing = await prisma.attendance.findUnique({ where: { employeeId_date: { employeeId: employee.id, date } } });

  if (existing?.status === 'LEAVE') {
    throw new BadRequestException("You're marked on leave today — contact an admin if this is incorrect.");
  }
  // Only on days they work here: from joining to their last working day.
  const day = date.toISOString().slice(0, 10);
  if (employee.dateOfJoining && day < employee.dateOfJoining.toISOString().slice(0, 10)) {
    throw new BadRequestException(`Your joining date is ${employee.dateOfJoining.toISOString().slice(0, 10)} — attendance starts then.`);
  }
  if (employee.lastWorkingDate && day > employee.lastWorkingDate.toISOString().slice(0, 10)) {
    throw new BadRequestException(`Your last working day was ${employee.lastWorkingDate.toISOString().slice(0, 10)}.`);
  }

  if (action === 'IN') {
    if (existing?.checkInTime) throw new BadRequestException('You already checked in today');
    return prisma.attendance.upsert({
      where: { employeeId_date: { employeeId: employee.id, date } },
      create: { companyId, employeeId: employee.id, date, status: 'PRESENT', checkInTime: time },
      // A half-day leave stays a half day: they're in for the other half.
      update: { checkInTime: time, ...(existing?.status === 'HALF_DAY' ? {} : { status: 'PRESENT' }) },
    });
  }

  if (!existing?.checkInTime) throw new BadRequestException('Please check in before checking out');
  if (existing.checkOutTime) throw new BadRequestException('You already checked out today');
  return prisma.attendance.update({ where: { id: existing.id }, data: { checkOutTime: time } });
}
