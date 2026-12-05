// The days a leave covers, worked out the same way for the balance, the
// attendance it writes and payroll: Saturdays (Nepal's weekly holiday) and
// the company's holidays are not leave days. A half-day leave is 0.5 of its
// one day. Days beyond the balance are unpaid — the LAST days of the leave.
import type { Prisma, PrismaClient } from '@prisma/client';

export type LeaveDay = { date: Date; key: string; weight: number; unpaid: number };

const ymd = (d: Date) => d.toISOString().slice(0, 10);
export const utcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export async function holidayKeys(
  db: Prisma.TransactionClient | PrismaClient,
  companyId: string,
  from: Date,
  to: Date,
): Promise<Set<string>> {
  const rows = await db.holiday.findMany({ where: { companyId, date: { gte: utcDay(from), lte: utcDay(to) } }, select: { date: true } });
  return new Set(rows.map((h) => ymd(h.date)));
}

export function leaveDays(
  req: { startDate: Date; endDate: Date; halfDay?: boolean | null; unpaidDays?: unknown },
  holidays: Set<string>,
  isPaidType: boolean,
): LeaveDay[] {
  const days: LeaveDay[] = [];
  const cur = utcDay(req.startDate);
  const last = utcDay(req.endDate);
  const weight = req.halfDay ? 0.5 : 1;
  while (cur <= last) {
    const key = ymd(cur);
    if (cur.getUTCDay() !== 6 && !holidays.has(key)) days.push({ date: new Date(cur), key, weight, unpaid: isPaidType ? 0 : weight });
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  if (isPaidType) {
    let left = Number(req.unpaidDays ?? 0);
    for (let i = days.length - 1; i >= 0 && left > 0; i--) {
      const u = Math.min(days[i].weight, left);
      days[i].unpaid = u;
      left = Math.round((left - u) * 10) / 10;
    }
  }
  return days;
}

export const sumWeight = (days: LeaveDay[]) => Math.round(days.reduce((s, d) => s + d.weight, 0) * 10) / 10;
