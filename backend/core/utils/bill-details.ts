import { BadRequestException } from '@nestjs/common';
import { paymentTermsDays } from '@easy-books/shared';

// Optional bill details from the Purchase / Sales forms (they used to be
// dropped silently): when the money still owed is due, the vendor's own bill
// number and who placed the order.

const text = (raw: unknown, label: string, max: number): string | null => {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new BadRequestException(`${label} must be text`);
  const v = raw.trim();
  if (v.length > max) throw new BadRequestException(`${label} is too long (max ${max} characters)`);
  return v || null;
};

// Due date: null when missing; must be a date and not before the bill date.
export function parseDueDate(raw: unknown, billDate: Date): Date | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const due = typeof raw === 'string' ? new Date(raw) : raw instanceof Date ? raw : null;
  if (!due || Number.isNaN(due.getTime())) throw new BadRequestException('Due date is not a valid date');
  if (due.toISOString().slice(0, 10) < billDate.toISOString().slice(0, 10)) {
    throw new BadRequestException("Due date can't be before the bill date");
  }
  return due;
}

export const parseVendorBillNumber = (raw: unknown) => text(raw, "Vendor's bill number", 60);
export const parseOrderedBy = (raw: unknown) => text(raw, 'Ordered by', 100);

// An udharo / part-paid bill with no due date takes one from the party's
// payment terms (NET-30 = bill date + 30 days; CUSTOM = the agreed days). A
// typed due date, a bill paid in full, or a party without terms keeps what it has.
export function dueDateFromTerms(
  dueDate: Date | null, payNowType: string, billDate: Date, terms: string | null | undefined, creditDays?: number | null,
): Date | null {
  if (dueDate || payNowType === 'FULL') return dueDate;
  const days = paymentTermsDays(terms, creditDays);
  if (!days) return null;
  const d = new Date(`${billDate.toISOString().slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}
