import { Injectable, Logger } from '@nestjs/common';
import { daysUntil, nepalToday, reminderStage, STAGE_RANK, withDue } from '../../../core/utils/bills-due';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { SchoolFinanceService } from './school-finance.service';
import { PayrollEngineService } from './payroll.engine';
import { NotificationServiceImpl } from './notification.service.impl';
import { PortalNotificationService } from './portal-notification.service';
import { bsYearMonth, effectiveModules, hasModule, PLAN_TIER_LABELS, type PlanTier } from '@easy-books/shared';
import { purgeRecycleBin } from './recycle-bin.service.impl';
import { IDEMPOTENCY_TTL_MS } from '../../modules/interceptors/idempotency.interceptor';

// Fully automatic monthly fee billing + payroll — no button click required.
// Deliberately runs DAILY rather than "on the 1st of the month": fee/payroll
// months are Bikram Sambat, which don't line up with AD month boundaries, so
// computing the exact BS rollover date is unnecessary complexity. Both
// billingRun() and processMonthlyPayroll() are already idempotent per
// (company, month) — billingRun() skips students already billed for that
// month, and calculateEmployeePayroll() looks up the existing row by
// (employeeId, month) — so running this daily just means the day the BS month
// actually rolls over, it quietly catches it; every other day it's a fast no-op.
//
// The daily reconciliation step below is genuinely daily, not monthly — it
// summarizes YESTERDAY's money movement (every company, not just schools)
// so nothing needs a human to remember to go check it.
@Injectable()
export class ScheduledTasksService {
  private readonly logger = new Logger(ScheduledTasksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly schoolFinance: SchoolFinanceService,
    private readonly payrollEngine: PayrollEngineService,
    private readonly notifications: NotificationServiceImpl,
    private readonly portalNotifications: PortalNotificationService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async notifyExpiredCompanies() {
    const now = new Date();
    const companies = await this.prisma.company.findMany({
      where: {
        isActive: true,
        subscriptionExpiresAt: { lte: now },
        accessBlockedNotifiedAt: null,
      },
      select: { id: true, name: true, lastRenewalRequestedAt: true },
    });

    for (const company of companies) {
      const claimed = await this.prisma.company.updateMany({
        where: { id: company.id, accessBlockedNotifiedAt: null },
        data: { accessBlockedNotifiedAt: now },
      });
      if (claimed.count === 0) continue;

      await Promise.all([
        this.notifications.notifyRole(company.id, ['ADMIN', 'ACCOUNTANT', 'STAFF', 'TEACHER'], {
          type: 'ACCESS_SUSPENDED',
          title: 'Temporarily paused',
            message: company.lastRenewalRequestedAt
              ? `${company.name}'s subscription has expired. Your data is safe and untouched. Thank you for your patience. Your renewal request is in progress.`
              : `${company.name}'s subscription has expired. Your data is safe and untouched. Please request a new subscription.`,
        }),
        this.notifications.notifySuperAdmins(company.id, {
          type: 'ACCESS_SUSPENDED',
          title: 'Subscription expired',
          message: `${company.name} has expired and is now locked out until renewed.`,
          link: '/settings',
          referenceType: 'COMPANY',
          referenceId: company.id,
        }),
      ]);
    }
  }

  // Tells a company's admin(s) their plan or free trial is about to run out —
  // 30, 7 and 1 day(s) before, each once (expiryReminderDays remembers the
  // last step sent; buying or renewing resets it).
  // Bills to pay / money to collect: each unpaid bill with a due date is
  // reminded once when it is due within 3 days and once when it goes overdue.
  // One notification per company and direction lists the bills that reached a
  // new stage tonight (bell icon; Admin + Accountant). dueReminder remembers
  // the stage sent, so a re-run never repeats it.
  // Bank guarantees about to expire: reminded at 30, 15 and 7 days, and once
  // more after the expiry date (still active = margin not yet released).
  // Each stage is sent once per guarantee; extending it starts over.
  async notifyBankGuarantees() {
    const today = nepalToday();
    const rank: Record<string, number> = { '30': 1, '15': 2, '7': 3, EXPIRED: 4 };
    const stageOf = (days: number) => (days < 0 ? 'EXPIRED' : days <= 7 ? '7' : days <= 15 ? '15' : days <= 30 ? '30' : null);
    const active = await this.prisma.bankGuarantee.findMany({
      where: { status: 'ACTIVE', company: { isActive: true } },
      select: { id: true, companyId: true, bgNumber: true, partyName: true, amount: true, expiryDateAd: true, reminderStage: true, direction: true },
    });
    for (const bg of active) {
      const days = daysUntil(bg.expiryDateAd, today);
      const stage = stageOf(days);
      if (!stage || (rank[stage] ?? 0) <= (rank[bg.reminderStage ?? ''] ?? 0)) continue;
      // Claim the stage first so two runs can't both send.
      const res = await this.prisma.bankGuarantee.updateMany({ where: { id: bg.id, reminderStage: bg.reminderStage }, data: { reminderStage: stage } });
      if (!res.count) continue;
      const amount = `NPR ${Number(bg.amount).toLocaleString('en-IN')}`;
      await this.notifications.notifyRole(bg.companyId, ['ADMIN', 'ACCOUNTANT'], {
        type: 'BANK_GUARANTEE_EXPIRING',
        title: stage === 'EXPIRED' ? `Bank guarantee ${bg.bgNumber} has expired` : `Bank guarantee ${bg.bgNumber} expires in ${days} day${days === 1 ? '' : 's'}`,
        message: stage === 'EXPIRED'
          ? `${bg.partyName} · ${amount}. Mark it released / expired to get the margin back, or extend it.`
          : `${bg.partyName} · ${amount}. ${bg.direction === 'GIVEN' ? 'Extend it with the bank if the work is not finished.' : 'Ask the vendor to extend it, or claim it before it expires.'}`,
        link: '/bank-guarantees',
        referenceType: 'BANK_GUARANTEE',
        referenceId: bg.id,
      });
    }
  }

  async notifyDueBills() {
    const today = nepalToday();
    // Only companies whose plan has due reminders (Standard and up, or an extra).
    const companies = (await this.prisma.company.findMany({ where: { isActive: true }, select: { id: true, enabledModules: true, businessType: true, planTier: true } }))
      .filter((c) => hasModule(effectiveModules(c), 'FEATURE_DUE_REMINDERS'));
    const money = (v: number) => `NPR ${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    const when = (b: { daysLeft: number | null; daysOverdue: number }) =>
      b.daysLeft! < 0 ? `${b.daysOverdue} day${b.daysOverdue === 1 ? '' : 's'} late`
        : b.daysLeft === 0 ? 'due today' : `due in ${b.daysLeft} day${b.daysLeft === 1 ? '' : 's'}`;

    for (const { id: companyId } of companies) {
      const where = { companyId, deletedAt: null, status: { in: ['PENDING', 'PARTIALLY_PAID'] as ('PENDING' | 'PARTIALLY_PAID')[] }, dueDate: { not: null } };
      const select = { id: true, dueDate: true, dueReminder: true, totalAmount: true, paidAmount: true, tdsAmount: true, tdsWithheld: true, returnedAmount: true };
      const [purchases, sales] = await Promise.all([
        this.prisma.purchaseOrder.findMany({ where, select: { ...select, vendorName: true } }),
        this.prisma.salesOrder.findMany({ where, select: { ...select, clientName: true } }),
      ]);
      const directions = [
        { kind: 'PAY' as const, rows: withDue(purchases, today).map((b) => ({ ...b, name: b.vendorName })) },
        { kind: 'COLLECT' as const, rows: withDue(sales, today).map((b) => ({ ...b, name: b.clientName })) },
      ];
      for (const d of directions) {
        const reached = d.rows
          .map((b) => ({ ...b, stage: reminderStage(b.daysLeft) }))
          .filter((b) => b.stage && (STAGE_RANK[b.stage] ?? 0) > (STAGE_RANK[b.dueReminder ?? ''] ?? 0))
          .sort((a, b) => a.daysLeft! - b.daysLeft!);
        if (!reached.length) continue;
        // Claim first (only if still at the old stage) so two runs can't both send.
        const claimed: typeof reached = [];
        for (const b of reached) {
          const res = d.kind === 'PAY'
            ? await this.prisma.purchaseOrder.updateMany({ where: { id: b.id, dueReminder: b.dueReminder }, data: { dueReminder: b.stage } })
            : await this.prisma.salesOrder.updateMany({ where: { id: b.id, dueReminder: b.dueReminder }, data: { dueReminder: b.stage } });
          if (res.count) claimed.push(b);
        }
        if (!claimed.length) continue;
        const overdue = claimed.filter((b) => b.stage === 'OVERDUE').length;
        const soon = claimed.length - overdue;
        const parts = [overdue && `${overdue} overdue`, soon && `${soon} due soon`].filter(Boolean).join(', ');
        const shown = claimed.slice(0, 5).map((b) => `${b.name} ${money(b.due)} (${when(b)})`);
        const more = claimed.length > 5 ? ` and ${claimed.length - 5} more` : '';
        await this.notifications.notifyRole(companyId, ['ADMIN', 'ACCOUNTANT'], {
          type: 'BILL_DUE',
          title: `${d.kind === 'PAY' ? 'Bills to pay' : 'Money to collect'}: ${parts}`,
          message: `${shown.join('; ')}${more}.`,
          link: '/',
          referenceType: d.kind === 'PAY' ? 'BILLS_TO_PAY' : 'MONEY_TO_COLLECT',
        });
      }
    }
  }

  // A scheduled downgrade's date has come: switch the tier and tell the admin.
  async applyPendingPlanTiers() {
    const due = await this.prisma.company.findMany({
      where: { pendingPlanTier: { not: null }, pendingPlanFrom: { lte: new Date() } },
      select: { id: true, name: true, pendingPlanTier: true },
    });
    for (const c of due) {
      const done = await this.prisma.company.updateMany({
        where: { id: c.id, pendingPlanTier: c.pendingPlanTier },
        data: { planTier: c.pendingPlanTier, pendingPlanTier: null, pendingPlanFrom: null },
      });
      if (!done.count) continue;
      const label = PLAN_TIER_LABELS[c.pendingPlanTier as PlanTier] ?? c.pendingPlanTier;
      await this.notifications.notifyRole(c.id, ['ADMIN'], {
        type: 'SYSTEM_AUTOMATION',
        title: `Plan changed to ${label}`,
        message: `${c.name}'s previous plan period ended; the ${label} plan you chose is now active.`,
        link: '/settings',
      });
    }
  }

  async notifyExpiringSubscriptions() {
    const DAY = 24 * 60 * 60 * 1000;
    const now = new Date();
    const companies = await this.prisma.company.findMany({
      where: { isActive: true, subscriptionExpiresAt: { gt: now, lte: new Date(now.getTime() + 30 * DAY) } },
      select: { id: true, name: true, planTier: true, planStatus: true, subscriptionExpiresAt: true, expiryReminderDays: true },
    });
    for (const c of companies) {
      const daysLeft = Math.ceil((c.subscriptionExpiresAt!.getTime() - now.getTime()) / DAY);
      const step = daysLeft <= 1 ? 1 : daysLeft <= 7 ? 7 : 30;
      if (c.expiryReminderDays != null && c.expiryReminderDays <= step) continue;
      const claimed = await this.prisma.company.updateMany({
        where: { id: c.id, OR: [{ expiryReminderDays: null }, { expiryReminderDays: { gt: step } }] },
        data: { expiryReminderDays: step },
      });
      if (claimed.count === 0) continue;
      const when = daysLeft <= 1 ? 'tomorrow' : `in ${daysLeft} days`;
      const date = c.subscriptionExpiresAt!.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kathmandu' });
      const trial = c.planStatus === 'TRIAL';
      await this.notifications.notifyRole(c.id, ['ADMIN'], {
        type: 'SUBSCRIPTION_EXPIRING',
        title: trial ? 'Free trial ending soon' : 'Plan expiring soon',
        message: trial
          ? `${c.name}'s free trial ends ${when} (${date}). Choose a plan in Settings → Subscription to keep using OneBook.`
          : `${c.name}'s ${PLAN_TIER_LABELS[c.planTier as PlanTier] ?? ''} plan expires ${when} (${date}). Renew in Settings → Subscription to avoid interruption.`.replace('  ', ' '),
        link: '/settings',
      });
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_1AM)
  async runMonthlyAutomation() {
    const currentBsMonth = bsYearMonth(new Date());

    // Downgrades whose paid period has ended switch tier tonight.
    try {
      await this.applyPendingPlanTiers();
    } catch (err) {
      this.logger.error(`Pending plan changes failed: ${(err as Error).message}`);
    }
    try {
      await this.notifyExpiringSubscriptions();
    } catch (err) {
      this.logger.error(`Subscription expiry reminders failed: ${(err as Error).message}`);
    }
    try {
      await this.notifyDueBills();
    } catch (err) {
      this.logger.error(`Bill due-date reminders failed: ${(err as Error).message}`);
    }
    try {
      await this.notifyBankGuarantees();
    } catch (err) {
      this.logger.error(`Bank guarantee reminders failed: ${(err as Error).message}`);
    }

    // Idempotency keys only need to outlive a retry — keep a day.
    try {
      await this.prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - IDEMPOTENCY_TTL_MS) } } });
    } catch (err) {
      this.logger.error(`Idempotency key cleanup failed: ${(err as Error).message}`);
    }
    const companies = await this.prisma.company.findMany({
      where: { isActive: true },
      select: {
        id: true, name: true, businessType: true,
        autoFeeBilling: true, autoInvoiceRelease: true, autoPayroll: true, autoReconciliation: true,
        autoLibraryReminders: true, autoPaymentProofReminders: true, recycleBinRetentionDays: true,
      },
    });

    for (const company of companies) {
      const updates: Array<{ label: string; items: { name: string; amount?: number }[] }> = [];
      let link: string | undefined;

      // Recycle bin auto-delete (Settings → Recycle Bin). Silent housekeeping —
      // not worth a notification on its own.
      if (company.recycleBinRetentionDays && company.recycleBinRetentionDays > 0) {
        try {
          const purged = await purgeRecycleBin(this.prisma, company.id, company.recycleBinRetentionDays);
          if (purged > 0) this.logger.log(`Recycle bin: purged ${purged} item(s) for "${company.name}"`);
        } catch (err) {
          this.logger.error(`Recycle bin cleanup failed for "${company.name}": ${(err as Error).message}`);
        }
      }

      if (company.businessType === 'SCHOOL' && company.autoFeeBilling) {
        try {
          const result = await this.schoolFinance.billingRun(
            company.id, currentBsMonth, undefined, undefined, undefined, company.autoInvoiceRelease,
          );
          if (result.created > 0) {
            this.logger.log(`Auto-billed ${result.created} student(s) for "${company.name}" — ${currentBsMonth}`);
            updates.push({
              label: `${result.created} fee invoice(s) generated for ${currentBsMonth}`,
              items: result.createdDetails.map((d) => ({ name: d.studentName, amount: d.amount })),
            });
            link = '/fees';
          }
        } catch (err) {
          this.logger.error(`Auto fee billing failed for "${company.name}": ${(err as Error).message}`);
        }
      }

      if (company.businessType === 'SCHOOL' && company.autoLibraryReminders) {
        try {
          await this.runLibraryDueSoonReminders(company.id);
        } catch (err) {
          this.logger.error(`Library due-date reminders failed for "${company.name}": ${(err as Error).message}`);
        }
      }

      if (company.autoPayroll) {
        try {
          const result = await this.payrollEngine.processMonthlyPayrollAwaited(company.id, currentBsMonth);
          if (result.queued > 0) {
            this.logger.log(`Auto-processed payroll for ${result.results.length}/${result.queued} employee(s) — "${company.name}" — ${currentBsMonth}`);
            if (result.results.length > 0) {
              updates.push({
                label: `${result.results.length} payslip(s) processed for ${currentBsMonth}`,
                items: result.results.map((r) => ({ name: r.employeeName, amount: r.netSalary })),
              });
              link = link ?? '/payroll';
            }
          }
        } catch (err) {
          this.logger.error(`Auto payroll processing failed for "${company.name}": ${(err as Error).message}`);
        }
      }

      if (company.businessType === 'SCHOOL' && company.autoPaymentProofReminders) {
        try {
          const proofReminder = await this.runPendingProofReminders(company.id);
          if (proofReminder) {
            updates.push(proofReminder);
            link = link ?? '/fees';
          }
        } catch (err) {
          this.logger.error(`Payment proof reminder failed for "${company.name}": ${(err as Error).message}`);
        }
      }

      if (company.autoReconciliation) {
        try {
          const recon = await this.runDailyReconciliation(company.id, company.businessType);
          if (recon) {
            updates.push(recon.update);
            // An imbalance is the most urgent thing in this whole notification —
            // it always wins the link, overriding fee/payroll links above.
            if (recon.imbalance) link = '/ledger';
            else link = link ?? '/transactions';
          }
        } catch (err) {
          this.logger.error(`Daily reconciliation failed for "${company.name}": ${(err as Error).message}`);
        }
      }

      if (updates.length > 0) {
        const totalItems = updates.reduce((sum, u) => sum + u.items.length, 0);
        try {
          // The client's own admins only: the details are client data.
          await this.notifications.notifyRole(company.id, ['ADMIN'], {
            type: 'SYSTEM_AUTOMATION',
            title: 'Nightly automation completed',
            message: `${totalItems} update(s) made automatically — ${updates.map((u) => u.label).join(', ')}.`,
            link,
            details: { month: currentBsMonth, runAt: new Date().toISOString(), updates },
          });
        } catch (err) {
          this.logger.error(`Failed to notify admins for "${company.name}": ${(err as Error).message}`);
        }
      }
    }
  }

  // Nudges a student 3 days before a borrowed library book is due — a fun,
  // kid-friendly reminder rather than a stern overdue notice. Only fires for
  // issues linked to a real student (studentId) — staff borrowers (memberName
  // only, no studentId) aren't portal users and have nothing to notify.
  private async runLibraryDueSoonReminders(companyId: string) {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const threeDaysStart = new Date(todayStart.getTime() + 3 * 86_400_000);
    const threeDaysEnd = new Date(threeDaysStart.getTime() + 86_400_000);

    const dueSoon = await this.prisma.bookIssue.findMany({
      where: {
        companyId, status: 'ISSUED', returnDate: null,
        studentId: { not: null },
        dueDate: { gte: threeDaysStart, lt: threeDaysEnd },
      },
      include: { book: { select: { title: true } } },
    });

    for (const issue of dueSoon) {
      try {
        // No student-portal library page exists yet to deep-link to — omit `link`
        // rather than pointing at a route that 404s.
        await this.portalNotifications.notifyStudent(companyId, issue.studentId!, {
          title: '📚 Your book is due soon!',
          message: `Just a friendly reminder — "${issue.book.title}" is due back in 3 days. Hope you're enjoying it! Don't forget to return it on time. 🌟`,
          referenceType: 'BOOK_ISSUE',
          referenceId: issue.id,
        });
      } catch (err) {
        this.logger.error(`Library reminder notification failed for issue ${issue.id}: ${(err as Error).message}`);
      }
    }
  }

  // Deliberately a reminder, never an auto-approval — the screenshot review
  // step exists specifically so a human checks the proof before money is
  // marked received; skipping that at 1am would defeat the whole point.
  // Folds into the same nightly "automation completed" notification as the
  // other checklist items instead of its own separate ping.
  private async runPendingProofReminders(companyId: string) {
    const pending = await this.prisma.feePayment.findMany({
      where: { companyId, status: 'PENDING_REVIEW' },
      include: { invoice: { include: { student: { select: { name: true } } } } },
    });
    if (pending.length === 0) return null;

    return {
      label: `${pending.length} payment proof(s) still awaiting review`,
      items: pending.map((p) => ({ name: p.invoice.student?.name ?? 'Student', amount: Number(p.amount) })),
    };
  }

  // Summarizes yesterday's money movement for one company: payments received
  // by method, overdue fee invoices (schools), and a debit=credit sanity check
  // on the ledger entries posted that day. Returns null if nothing happened —
  // most days for a small company, so this stays a fast no-op like the rest.
  private async runDailyReconciliation(companyId: string, businessType: string | null) {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterdayStart = new Date(todayStart.getTime() - 86_400_000);

    const transactions = await this.prisma.transaction.findMany({
      where: { companyId, dateAd: { gte: yesterdayStart, lt: todayStart }, status: 'COMPLETED' },
      select: { type: true, category: true, amount: true },
    });

    const entries = await this.prisma.ledgerEntry.findMany({
      where: { companyId, createdAt: { gte: yesterdayStart, lt: todayStart } },
      select: { debit: true, credit: true },
    });
    const totalDebit = entries.reduce((s, e) => s + Number(e.debit), 0);
    const totalCredit = entries.reduce((s, e) => s + Number(e.credit), 0);
    const imbalance = entries.length > 0 && Math.abs(totalDebit - totalCredit) > 0.01;

    let overdueCount = 0;
    let overdueTotal = 0;
    if (businessType === 'SCHOOL') {
      const overdue = await this.prisma.feeInvoice.findMany({
        where: { companyId, status: { in: ['PENDING', 'PARTIAL'] }, dueDate: { lt: now } },
        select: { totalAmount: true, paidAmount: true },
      });
      overdueCount = overdue.length;
      overdueTotal = overdue.reduce((s, i) => s + (Number(i.totalAmount) - Number(i.paidAmount)), 0);
    }

    if (transactions.length === 0 && overdueCount === 0 && !imbalance) return null;

    const byType = new Map<string, number>();
    let totalIncome = 0;
    let totalExpense = 0;
    for (const t of transactions) {
      byType.set(t.type, (byType.get(t.type) ?? 0) + Number(t.amount));
      if (t.category === 'INCOME') totalIncome += Number(t.amount);
      else if (t.category === 'EXPENSE') totalExpense += Number(t.amount);
    }

    const parts: string[] = [];
    if (transactions.length > 0) parts.push(`Rs. ${totalIncome.toFixed(2)} received, Rs. ${totalExpense.toFixed(2)} spent (${transactions.length} transactions)`);
    if (overdueCount > 0) parts.push(`${overdueCount} overdue invoice(s) totaling Rs. ${overdueTotal.toFixed(2)}`);
    if (imbalance) parts.push(`⚠ ledger imbalance detected — debits Rs. ${totalDebit.toFixed(2)} vs credits Rs. ${totalCredit.toFixed(2)}`);

    return {
      imbalance,
      update: {
        label: `Daily reconciliation — ${parts.join('; ')}`,
        items: [...byType.entries()].map(([type, amount]) => ({ name: type, amount })),
      },
    };
  }
}
