// What is still owed on purchase / sales bills and when it is due — shared by
// the Dashboard cards (bills to pay / money to collect) and the nightly
// reminders. "Due" is the cash still to pay or collect: total − what payments
// cleared − TDS still to keep back. Dates are Nepal calendar days.

export const DUE_SOON_DAYS = 3; // reminder window before the due date
export const DUE_THIS_WEEK_DAYS = 7; // Dashboard "due this week"

export type DueBill = {
  id: string;
  dueDate: Date | null;
  totalAmount: unknown;
  paidAmount: unknown;
  tdsAmount: unknown;
  tdsWithheld: unknown;
  returnedAmount?: unknown; // taken off by credit / debit notes
};

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const dayNo = (d: string) => Math.round(new Date(`${d}T00:00:00Z`).getTime() / 86_400_000);

// Days from today until a date (negative = already past), Nepal calendar.
export const daysUntil = (date: Date, today = nepalToday()) => dayNo(date.toISOString().slice(0, 10)) - dayNo(today);

export const nepalToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(now);
// That Nepal day as a date (midnight UTC), the way bill dates are stored. The
// server clock is UTC, so new Date() still says yesterday from midnight to
// 5:45 am Nepal time — entries dated with it landed on the wrong day.
export const nepalDay = (now = new Date()) => new Date(`${nepalToday(now)}T00:00:00Z`);

// Each bill with money still owed: `due`, and `daysLeft` until its due date
// (negative = overdue, null = no due date).
export function withDue<T extends DueBill>(bills: T[], today = nepalToday()) {
  return bills
    .map((b) => {
      const due = round2(Number(b.totalAmount) - (Number(b.returnedAmount) || 0) - Number(b.paidAmount) - (Number(b.tdsAmount) - Number(b.tdsWithheld)));
      const daysLeft = b.dueDate ? dayNo(b.dueDate.toISOString().slice(0, 10)) - dayNo(today) : null;
      return { ...b, due, daysLeft, daysOverdue: daysLeft != null && daysLeft < 0 ? -daysLeft : 0 };
    })
    .filter((b) => b.due > 0.005);
}

// Dashboard buckets: overdue (most late first), due within a week (soonest
// first), plus totals incl. later and no-due-date bills.
export function bucketDue<T extends { due: number; daysLeft: number | null }>(rows: T[], limit = 20) {
  const overdue = rows.filter((r) => r.daysLeft != null && r.daysLeft < 0).sort((a, b) => a.daysLeft! - b.daysLeft!);
  const dueThisWeek = rows.filter((r) => r.daysLeft != null && r.daysLeft >= 0 && r.daysLeft <= DUE_THIS_WEEK_DAYS).sort((a, b) => a.daysLeft! - b.daysLeft!);
  const later = rows.filter((r) => r.daysLeft != null && r.daysLeft > DUE_THIS_WEEK_DAYS);
  const noDueDate = rows.filter((r) => r.daysLeft == null);
  const sum = (list: T[]) => ({ count: list.length, amount: round2(list.reduce((t, r) => t + r.due, 0)) });
  return {
    overdue: overdue.slice(0, limit),
    dueThisWeek: dueThisWeek.slice(0, limit),
    totals: { overdue: sum(overdue), dueThisWeek: sum(dueThisWeek), later: sum(later), noDueDate: sum(noDueDate), all: sum(rows) },
  };
}

// Reminder stage of a bill: OVERDUE after the due date, DUE_SOON within
// DUE_SOON_DAYS of it (today included), else none.
export function reminderStage(daysLeft: number | null): 'DUE_SOON' | 'OVERDUE' | null {
  if (daysLeft == null) return null;
  if (daysLeft < 0) return 'OVERDUE';
  return daysLeft <= DUE_SOON_DAYS ? 'DUE_SOON' : null;
}
export const STAGE_RANK: Record<string, number> = { DUE_SOON: 1, OVERDUE: 2 };
