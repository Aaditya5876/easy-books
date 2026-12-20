import { createWithEmployeeId } from './self-service-employee.util';
import { BadRequestException, Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { assertTaskLink } from '../../../core/utils/task-link';
import { CreateEmployeeDTO, UpdateEmployeeDTO } from '@easy-books/shared';
import { Prisma } from '@prisma/client';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';

// An employee's private papers ([{ url, type, name }]): only this company's
// uploads. Kept on the employee only — never in Memo (every staff can open it).
function employeeDocuments(companyId: string, docs: unknown): { documents?: unknown } {
  if (docs === undefined) return {};
  const list = (Array.isArray(docs) ? docs : []) as { url: string; type: string; name?: string | null }[];
  const urls = billAttachmentUrls(companyId, list.map((d) => d.url));
  const documents = list.map((d, i) => ({ url: urls[i], type: d.type, name: d.name?.trim() || null }));
  return { documents: documents.length ? documents : Prisma.DbNull };
}

@Injectable()
export class EmployeeServiceImpl {
  constructor(private readonly prisma: PrismaService) {}

  // Case/whitespace-insensitive duplicate guard — the DB unique index on
  // (companyId, employeeId) is case-sensitive and doesn't trim, so
  // "EMP-001"/"emp-001"/"EMP-001 " would otherwise all slide through as
  // separate employees instead of colliding. Deliberately does NOT filter by
  // deletedAt: the DB index isn't partial either — a soft-deleted employee's
  // ID still collides at the DB level, so this must match that or callers get
  // a raw unhandled P2002 instead of this friendly message.
  private async assertEmployeeIdFree(companyId: string, employeeId: string, excludeId?: string) {
    const existing = await this.prisma.employee.findFirst({
      where: {
        companyId,
        employeeId: { equals: employeeId, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (existing) throw new ConflictException(`Employee ID "${employeeId}" is already in use`);
  }

  // Each row carries its app access: the login (matched by email, the same
  // link attendance/leave use) — role, duties, suspended or not — or null for
  // an employee who doesn't use the app.
  async findAll(companyId: string) {
    const [employees, members] = await Promise.all([
      this.prisma.employee.findMany({ where: { companyId, deletedAt: null }, orderBy: { createdAt: 'desc' } }),
      this.prisma.user.findMany({
        where: { userCompanies: { some: { companyId } }, role: { not: 'SUPER_ADMIN' } },
        select: { id: true, email: true, role: true, staffTags: true, isActive: true, lastLoginAt: true },
      }),
    ]);
    const byEmail = new Map(members.map((u) => [u.email.toLowerCase(), u]));
    return employees.map((e) => {
      const u = e.email ? byEmail.get(e.email.toLowerCase()) : undefined;
      return { ...e, login: u ? { userId: u.id, role: u.role, staffTags: u.staffTags, isActive: u.isActive, lastLoginAt: u.lastLoginAt } : null };
    });
  }

  // Name-only listing for pickers/labels (e.g. "assign class teacher") that need to
  // resolve an employee id to a display name without exposing salary/PAN/bank data
  // to roles that shouldn't see the full HR record (TEACHER, plain STAFF).
  async findAllDirectory(companyId: string) {
    return this.prisma.employee.findMany({
      where: { companyId, deletedAt: null },
      // Contact details only — never salary, PAN or bank data.
      select: { id: true, name: true, designation: true, department: true, phone: true, email: true },
      orderBy: { name: 'asc' },
    });
  }

  async findOne(id: string, companyId: string) {
    const emp = await this.prisma.employee.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!emp) throw new NotFoundException('Employee not found');
    return emp;
  }

  async create(dto: CreateEmployeeDTO) {
    await assertTaskLink(this.prisma, dto.companyId, dto.taskId);
    const name = dto.name?.trim();
    const typed = dto.employeeId?.trim();
    const dates = employeeDates(dto);
    const panNumber = dto.panNumber?.trim() || null;
    const papers = employeeDocuments(dto.companyId, dto.documents);
    if (typed) {
      await this.assertEmployeeIdFree(dto.companyId, typed);
      return this.prisma.employee.create({ data: { ...dto, name, employeeId: typed, panNumber, ...dates, ...papers } as any });
    }
    // No ID typed: the next free EMP-number (shared with auto-created records).
    return createWithEmployeeId(this.prisma, dto.companyId, (employeeId) =>
      this.prisma.employee.create({ data: { ...dto, name, employeeId, panNumber, ...dates, ...papers } as any }));
  }

  async update(id: string, companyId: string, dto: UpdateEmployeeDTO) {
    const existing = await this.prisma.employee.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Employee not found');
    await assertTaskLink(this.prisma, companyId, dto.taskId);
    // A blank ID on edit keeps the current one (it can't be removed).
    const employeeId = dto.employeeId?.trim() || undefined;
    if (employeeId !== undefined) {
      await this.assertEmployeeIdFree(companyId, employeeId, id);
    }
    const name = dto.name?.trim();
    const { employeeId: _typedId, ...rest } = dto;
    const dates = employeeDates(dto);
    const joining = dates.dateOfJoining !== undefined ? dates.dateOfJoining : existing.dateOfJoining;
    const last = dates.lastWorkingDate !== undefined ? dates.lastWorkingDate : existing.lastWorkingDate;
    if (joining && last && last < joining) throw new BadRequestException("Last working day can't be before the joining date");
    return this.prisma.employee.update({
      where: { id },
      data: {
        ...rest, ...dates, ...employeeDocuments(companyId, dto.documents),
        ...(dto.panNumber !== undefined ? { panNumber: dto.panNumber?.trim() || null } : {}),
        ...(name !== undefined ? { name } : {}), ...(employeeId !== undefined ? { employeeId } : {}),
      } as any,
    });
  }

  async remove(id: string, companyId: string) {
    const emp = await this.prisma.employee.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!emp) throw new NotFoundException('Employee not found');
    // Salary worked out but not paid yet would be hidden with them.
    const unpaid = await this.prisma.payroll.count({ where: { companyId, employeeId: id, status: { in: ['PROCESSED', 'ON_HOLD', 'PENDING'] } } });
    if (unpaid) throw new BadRequestException(`Can't delete ${emp.name}: ${unpaid} salary month(s) not paid yet — pay them in Payroll first`);
    return this.prisma.employee.update({ where: { id }, data: { deletedAt: new Date() } });
  }
}

// "2026-12-10" from the form → a date ('' / null clears it; missing keeps it).
function employeeDates(dto: { dateOfJoining?: string | null; lastWorkingDate?: string | null }) {
  const one = (v: string | null | undefined) => (v === undefined ? undefined : v ? new Date(`${v.slice(0, 10)}T00:00:00Z`) : null);
  const out: { dateOfJoining?: Date | null; lastWorkingDate?: Date | null } = {};
  if (dto.dateOfJoining !== undefined) out.dateOfJoining = one(dto.dateOfJoining);
  if (dto.lastWorkingDate !== undefined) out.lastWorkingDate = one(dto.lastWorkingDate);
  return out;
}
