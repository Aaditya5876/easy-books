import { daysUntil, nepalToday } from '../../../core/utils/bills-due';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { adToBs, defaultCostBehavior, effectiveModules, hasModule } from '@easy-books/shared';
import { getCurrentFiscalYearRange } from './dashboard.service.impl';

// Purchases post to these EXPENSE/INCOME system accounts (LedgerPostingService).
// "Total Expenses" leaves them out so a purchase isn't counted twice — it
// already shows as "Total Purchase".
const PURCHASE_ACCOUNTS = new Set(['Purchase Expenses', 'Purchase Returns']);
const QUOTATION_REMARKS = ['QUOTED', 'WORK_DONE', 'CANCELLED', 'REVISED', 'BILLED'] as const;
const AGING_BUCKETS = [
  { label: '0-30', max: 30 },
  { label: '31-90', max: 90 },
  { label: '91-180', max: 180 },
  { label: '180+', max: Infinity },
];

const n = (v: unknown) => Number(v ?? 0);
const round = (v: number) => Math.round(v * 100) / 100;
const bsMonth = (d: Date) => adToBs(d).slice(0, 7);
const dayStart = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

// Totals are added up in the database, grouped by day: a busy year has tens of
// thousands of ledger lines and bill lines, and loading them all made the home
// page slow. Days are the server's local days (as adToBs reads a date), so a
// bill just after midnight lands in the same BS month as before.
const localDay = (col: Prisma.Sql) => Prisma.sql`to_char(${col} - make_interval(mins => ${new Date().getTimezoneOffset()}), 'YYYY-MM-DD')`;
const fromDay = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d); };
type DayRow = { day: string };

// Everything the dashboard shows, computed server-side from real records in
// one call — the page used to re-derive it in the browser from guessed field
// names and showed zeros. Same response for business and school companies.
@Injectable()
export class DashboardOverviewService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview(companyId: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { businessType: true, enabledModules: true, planTier: true } });
    if (!company) throw new NotFoundException('Company not found');
    const isSchool = company.businessType === 'SCHOOL';
    const { startAd, endAd, fiscalYear } = getCurrentFiscalYearRange();
    const fy = { gte: startAd, lte: endAd };
    const today = dayStart();

    const open = ['PENDING', 'IN_PROGRESS'] as const;
    const taskSelect = {
      id: true, taskNumber: true, title: true, workflowType: true, status: true, priority: true, dueDate: true, dueTime: true,
      assignedTo: true, assignedName: true, assignedContact: true, department: true, partyName: true,
    } as const;

    const [
      salesByDay, purchasesByDay, outstandingSales, outstandingPurchases, accounts, banks, inventory,
      plByDay, stockSoldByDay, topSellingRows, stockBoughtByDay, lastPurchases,
      quotationGroups, taskGroups, overdueCount, activeTasks, appointments,
      txnsByDay, pendingTxnRows, chequeTxnRefs, cheques, feeCollection, feeOutstanding, activeBgs,
    ] = await Promise.all([
      this.prisma.$queryRaw<(DayRow & { total: Prisma.Decimal; n: bigint })[]>`
        SELECT ${localDay(Prisma.sql`"dateAd"`)} AS day, SUM("totalAmount") AS total, COUNT(*) AS n
        FROM sales_orders WHERE "companyId" = ${companyId} AND "deletedAt" IS NULL AND "dateAd" BETWEEN ${startAd} AND ${endAd}
        GROUP BY 1`,
      this.prisma.$queryRaw<(DayRow & { total: Prisma.Decimal; n: bigint })[]>`
        SELECT ${localDay(Prisma.sql`"dateAd"`)} AS day, SUM("totalAmount") AS total, COUNT(*) AS n
        FROM purchase_orders WHERE "companyId" = ${companyId} AND "deletedAt" IS NULL AND "dateAd" BETWEEN ${startAd} AND ${endAd}
        GROUP BY 1`,
      this.prisma.salesOrder.aggregate({ where: { companyId, deletedAt: null, status: { in: ['PENDING', 'PARTIALLY_PAID'] } }, _sum: { totalAmount: true, paidAmount: true } }),
      this.prisma.purchaseOrder.aggregate({ where: { companyId, deletedAt: null, status: { in: ['PENDING', 'PARTIALLY_PAID'] } }, _sum: { totalAmount: true, paidAmount: true } }),
      this.prisma.ledgerAccount.findMany({
        where: { companyId, accountType: { in: ['INCOME', 'EXPENSE', 'ASSET'] } },
        select: { id: true, accountName: true, accountType: true, costBehavior: true, contactId: true, currentBalance: true },
      }),
      // Each bank's balance is its ledger account's (money in and out through it).
      this.prisma.bankAccount.findMany({ where: { companyId }, select: { id: true, bankName: true, accountNumber: true, paymentType: true, currentBalance: true, ledgerAccount: { select: { currentBalance: true } } }, orderBy: { bankName: 'asc' } })
        .then(async (rows) => {
          const list = rows.map(({ ledgerAccount, ...b }) => ({ ...b, currentBalance: ledgerAccount ? ledgerAccount.currentBalance : b.currentBalance }));
          // Bank money not tied to a saved account (before banks were added, or with none saved).
          const shared = await this.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: 'Bank Account', isSystem: true }, select: { id: true, currentBalance: true } });
          if (shared && Math.abs(Number(shared.currentBalance)) > 0.005) {
            list.push({ id: shared.id, bankName: 'Bank (no account chosen)', accountNumber: '', paymentType: 'BANK', currentBalance: shared.currentBalance });
          }
          return list;
        }),
      this.prisma.inventoryItem.findMany({
        where: { companyId, deletedAt: null },
        select: { id: true, itemName: true, partNumber: true, quantity: true, unit: true, unitPurchasePrice: true, unitSellingPrice: true, lowStockThreshold: true, createdAt: true, batchNo: true, expiryDate: true, expiryAlertDays: true },
      }),
      // Income and expense ledger lines this year, per account per day.
      // Party (client/vendor) accounts carry memo-only lines; left out.
      this.prisma.$queryRaw<(DayRow & { accountId: string; debit: Prisma.Decimal; credit: Prisma.Decimal; debits: bigint })[]>`
        SELECT e."accountId", ${localDay(Prisma.sql`e."dateAd"`)} AS day,
               SUM(e.debit) AS debit, SUM(e.credit) AS credit, COUNT(*) FILTER (WHERE e.debit > 0) AS debits
        FROM ledger_entries e JOIN ledger_accounts a ON a.id = e."accountId"
        WHERE e."companyId" = ${companyId} AND e."dateAd" BETWEEN ${startAd} AND ${endAd}
          AND a."accountType"::text IN ('INCOME', 'EXPENSE') AND a."contactId" IS NULL
        GROUP BY 1, 2`,
      // Stocked items sold this year, per day.
      this.prisma.$queryRaw<(DayRow & { total: Prisma.Decimal })[]>`
        SELECT ${localDay(Prisma.sql`o."dateAd"`)} AS day, SUM(i."lineTotal") AS total
        FROM sales_order_items i JOIN sales_orders o ON o.id = i."salesOrderId"
        WHERE o."companyId" = ${companyId} AND o."deletedAt" IS NULL AND o."dateAd" BETWEEN ${startAd} AND ${endAd}
          AND i."inventoryItemId" IS NOT NULL
        GROUP BY 1`,
      // Top 10 sellers this year: stocked items by item, others by description.
      this.prisma.$queryRaw<{ itemId: string | null; description: string; quantity: Prisma.Decimal; amount: Prisma.Decimal }[]>`
        SELECT MIN(i."inventoryItemId") AS "itemId", MIN(i.description) AS description,
               SUM(i.quantity) AS quantity, SUM(i."lineTotal") AS amount
        FROM sales_order_items i JOIN sales_orders o ON o.id = i."salesOrderId"
        WHERE o."companyId" = ${companyId} AND o."deletedAt" IS NULL AND o."dateAd" BETWEEN ${startAd} AND ${endAd}
        GROUP BY COALESCE(i."inventoryItemId", 'desc:' || lower(btrim(i.description, E' \t\r\n')))
        ORDER BY quantity DESC, amount DESC
        LIMIT 10`,
      // Stocked items bought this year, per day.
      this.prisma.$queryRaw<(DayRow & { total: Prisma.Decimal })[]>`
        SELECT ${localDay(Prisma.sql`o."dateAd"`)} AS day, SUM(i."lineTotal") AS total
        FROM purchase_order_items i JOIN purchase_orders o ON o.id = i."purchaseOrderId"
        WHERE o."companyId" = ${companyId} AND o."deletedAt" IS NULL AND o."dateAd" BETWEEN ${startAd} AND ${endAd}
          AND i."inventoryItemId" IS NOT NULL
        GROUP BY 1`,
      // When each item was last bought in (any year), for stock aging.
      this.prisma.$queryRaw<{ itemId: string; last: Date }[]>`
        SELECT i."inventoryItemId" AS "itemId", MAX(o."dateAd") AS last
        FROM purchase_order_items i JOIN purchase_orders o ON o.id = i."purchaseOrderId"
        WHERE o."companyId" = ${companyId} AND o."deletedAt" IS NULL AND i."inventoryItemId" IS NOT NULL
        GROUP BY 1`,
      this.prisma.quotation.groupBy({ by: ['remark'], where: { companyId, dateAd: fy }, _count: { _all: true }, _sum: { totalAmount: true } }),
      this.prisma.task.groupBy({ by: ['status'], where: { companyId, deletedAt: null }, _count: { _all: true } }),
      this.prisma.task.count({ where: { companyId, deletedAt: null, status: { in: [...open] }, dueDate: { lt: today } } }),
      // The 25 open jobs due soonest (no due date last).
      this.prisma.task.findMany({
        where: { companyId, deletedAt: null, status: { in: [...open] } },
        select: taskSelect, orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { taskNumber: 'asc' }], take: 25,
      }),
      this.prisma.task.findMany({
        where: { companyId, deletedAt: null, workflowType: 'APPOINTMENT', status: { in: [...open] }, dueDate: { gte: today } },
        select: taskSelect, orderBy: [{ dueDate: 'asc' }, { taskNumber: 'asc' }], take: 10,
      }),
      this.prisma.$queryRaw<(DayRow & { category: string; total: Prisma.Decimal })[]>`
        SELECT ${localDay(Prisma.sql`"dateAd"`)} AS day, category::text AS category, SUM(amount) AS total
        FROM transactions
        WHERE "companyId" = ${companyId} AND status::text = 'COMPLETED' AND "dateAd" BETWEEN ${startAd} AND ${endAd}
          AND category::text IN ('INCOME', 'EXPENSE')
        GROUP BY 1, 2`,
      // Pay-later transactions, and cheque ones made before cheques were tracked on their own.
      this.prisma.transaction.findMany({
        where: { companyId, status: 'PENDING', type: { in: ['CHEQUE', 'CREDIT'] } },
        select: { id: true, type: true, category: true, amount: true, partyName: true, reference: true, description: true, dateAd: true, createdAt: true, bankAccount: { select: { bankName: true } } },
        orderBy: { dateAd: 'asc' },
      }),
      this.prisma.cheque.findMany({ where: { companyId, referenceType: 'TRANSACTION' }, select: { referenceId: true } }),
      this.prisma.cheque.findMany({
        where: { companyId, status: { in: ['ISSUED', 'DEPOSITED'] } },
        select: { id: true, chequeNumber: true, partyName: true, amount: true, dateAd: true, issueDate: true, createdAt: true, isReceivable: true, status: true, notes: true, bankAccount: { select: { bankName: true } } },
        orderBy: { dateAd: 'asc' },
      }),
      isSchool
        ? this.prisma.feePayment.aggregate({ where: { companyId, status: 'CONFIRMED', paidAt: fy }, _sum: { amount: true } })
        : null,
      isSchool
        ? this.prisma.feeInvoice.aggregate({ where: { companyId, status: { in: ['PENDING', 'PARTIAL'] } }, _sum: { totalAmount: true, paidAmount: true } })
        : null,
      // Bank guarantees still active: those expiring within 30 days (or past
      // their expiry date) are shown so they get extended or released in time.
      this.prisma.bankGuarantee.findMany({
        where: { companyId, status: 'ACTIVE' },
        select: { id: true, bgNumber: true, partyName: true, amount: true, expiryDateAd: true, direction: true },
        orderBy: { expiryDateAd: 'asc' },
      }),
    ]);
    const trackedAsCheque = new Set(chequeTxnRefs.map((c) => c.referenceId).filter(Boolean));
    const pendingTxns = pendingTxnRows.filter((t) => !trackedAsCheque.has(t.id));

    // ── Ledger: income, expenses (fixed/variable), cash ────────────────────
    const incomeAccts = accounts.filter((a) => a.accountType === 'INCOME' && !a.contactId);
    const expenseAccts = accounts.filter((a) => a.accountType === 'EXPENSE' && !a.contactId);
    const accountById = new Map(accounts.map((a) => [a.id, a]));

    let income = 0, allExpenses = 0, totalExpenses = 0, fixed = 0, variable = 0, expenseCount = 0;
    const expenseByAccount = new Map<string, number>();
    const monthly = new Map<string, { month: string; sales: number; purchase: number; expenses: number; inflow: number; outflow: number; stockPurchased: number; stockSold: number }>();
    const month = (day: string) => {
      const key = bsMonth(fromDay(day));
      if (!monthly.has(key)) monthly.set(key, { month: key, sales: 0, purchase: 0, expenses: 0, inflow: 0, outflow: 0, stockPurchased: 0, stockSold: 0 });
      return monthly.get(key)!;
    };

    for (const e of plByDay) {
      const acct = accountById.get(e.accountId);
      if (!acct) continue;
      if (acct.accountType === 'INCOME') { income += n(e.credit) - n(e.debit); continue; }
      const amount = n(e.debit) - n(e.credit);
      allExpenses += amount;
      // Purchases already show as "Total Purchase"; not counted twice.
      if (PURCHASE_ACCOUNTS.has(acct.accountName)) continue;
      totalExpenses += amount;
      expenseCount += n(e.debits);
      month(e.day).expenses += amount;
      expenseByAccount.set(acct.accountName, (expenseByAccount.get(acct.accountName) ?? 0) + amount);
      if ((acct.costBehavior ?? defaultCostBehavior(acct.accountName)) === 'FIXED') fixed += amount;
      else variable += amount;
    }

    const cashAccount = accounts.find((a) => a.accountType === 'ASSET' && a.accountName === 'Cash in Hand');

    // ── Sales / purchases / cash flow by BS month ──────────────────────────
    for (const r of salesByDay) month(r.day).sales += n(r.total);
    for (const r of purchasesByDay) month(r.day).purchase += n(r.total);
    let inflow = 0, outflow = 0;
    for (const t of txnsByDay) {
      if (t.category === 'INCOME') { inflow += n(t.total); month(t.day).inflow += n(t.total); }
      if (t.category === 'EXPENSE') { outflow += n(t.total); month(t.day).outflow += n(t.total); }
    }

    // ── Inventory ──────────────────────────────────────────────────────────
    const itemById = new Map(inventory.map((i) => [i.id, i]));
    const lowStock = inventory.filter((i) => n(i.quantity) > 0 && n(i.quantity) <= n(i.lowStockThreshold));
    const outOfStock = inventory.filter((i) => n(i.quantity) <= 0);
    const itemName = (i: { itemName: string | null; partNumber: string | null }) => i.itemName || i.partNumber || 'Unnamed item';

    let soldValueFY = 0;
    for (const r of stockSoldByDay) {
      soldValueFY += n(r.total);
      month(r.day).stockSold += n(r.total);
    }
    const topSelling = topSellingRows.map((r) => {
      const stocked = r.itemId ? itemById.get(r.itemId) : undefined;
      return { name: stocked ? itemName(stocked) : r.description, quantity: n(r.quantity), amount: round(n(r.amount)) };
    });

    for (const r of stockBoughtByDay) month(r.day).stockPurchased += n(r.total);
    const lastPurchase = new Map(lastPurchases.map((r) => [r.itemId, r.last]));
    // Age = days since the item was last bought in (or created, if never bought).
    const aging = AGING_BUCKETS.map((b) => ({ label: b.label, count: 0, value: 0 }));
    for (const i of inventory) {
      if (n(i.quantity) <= 0) continue;
      const since = lastPurchase.get(i.id) ?? i.createdAt;
      const days = Math.floor((today.getTime() - dayStart(since).getTime()) / 86_400_000);
      const idx = AGING_BUCKETS.findIndex((b) => days <= b.max);
      aging[idx].count++;
      aging[idx].value += n(i.quantity) * n(i.unitPurchasePrice);
    }

    // Expired, or expiring within the item's own alert window (default 30
    // days). Date-only comparison in UTC, the way expiry dates are stored.
    const todayUtc = Date.parse(new Date().toISOString().slice(0, 10));
    // Expiry alerts are part of the batch & expiry feature (Standard and up).
    const tracksExpiry = hasModule(effectiveModules(company), 'FEATURE_BATCH_EXPIRY');
    const expiring = inventory
      .filter((i) => tracksExpiry && i.expiryDate && n(i.quantity) > 0)
      .map((i) => {
        const daysLeft = Math.round((Date.parse(i.expiryDate!.toISOString().slice(0, 10)) - todayUtc) / 86_400_000);
        return { i, daysLeft, window: i.expiryAlertDays ?? 30 };
      })
      .filter((x) => x.daysLeft <= x.window)
      .sort((a, b) => a.daysLeft - b.daysLeft)
      .slice(0, 25)
      .map(({ i, daysLeft }) => ({
        id: i.id, name: itemName(i), batchNo: i.batchNo, expiryDate: i.expiryDate, daysLeft, expired: daysLeft < 0,
        quantity: n(i.quantity), unit: i.unit,
      }));

    // ── Quotations by remark ───────────────────────────────────────────────
    const byRemark = Object.fromEntries(QUOTATION_REMARKS.map((r) => [r, { count: 0, amount: 0 }])) as Record<string, { count: number; amount: number }>;
    let quotationCount = 0, quotationAmount = 0;
    for (const g of quotationGroups) {
      byRemark[g.remark] = { count: g._count._all, amount: round(n(g._sum.totalAmount)) };
      quotationCount += g._count._all;
      quotationAmount += n(g._sum.totalAmount);
    }

    // ── Tasks ──────────────────────────────────────────────────────────────
    const taskCount = (status: string) => taskGroups.find((g) => g.status === status)?._count._all ?? 0;
    const active = activeTasks.map((t) => ({ ...t, overdue: !!t.dueDate && t.dueDate < today }));

    // ── Cheque reminders (transactions awaiting clearance + cheque register) ─
    const endOfToday = new Date(today.getTime() + 86_400_000 - 1);
    const reminder = (r: {
      id: string; source: string; kind: string; receivable: boolean; partyName: string | null; chequeNumber: string | null;
      amount: unknown; chequeDate: Date; issuedDate: Date; bankName: string | null; description: string | null;
    }) => ({
      id: r.id,
      source: r.source,
      kind: r.kind,
      partyName: r.partyName,
      // Who wrote the cheque: the party for money coming in, our bank for money going out.
      issuedBy: r.receivable ? r.partyName : r.bankName,
      chequeNumber: r.chequeNumber,
      amount: n(r.amount),
      chequeDate: r.chequeDate,
      issuedDate: r.issuedDate,
      bankName: r.bankName,
      description: r.description,
      isPostDated: dayStart(r.chequeDate) > dayStart(r.issuedDate),
      isDue: r.chequeDate <= endOfToday,
    });
    const reminders = [
      ...pendingTxns.map((t) => ({
        receivable: t.category === 'INCOME',
        row: reminder({
          id: t.id, source: 'transaction', kind: t.type, receivable: t.category === 'INCOME', partyName: t.partyName,
          chequeNumber: t.reference, amount: t.amount, chequeDate: t.dateAd, issuedDate: t.createdAt,
          bankName: t.bankAccount?.bankName ?? null, description: t.description,
        }),
      })),
      ...cheques.map((c) => ({
        receivable: c.isReceivable,
        row: reminder({
          id: c.id, source: 'cheque', kind: 'CHEQUE', receivable: c.isReceivable, partyName: c.partyName,
          chequeNumber: c.chequeNumber, amount: c.amount, chequeDate: c.dateAd, issuedDate: c.issueDate ?? c.createdAt,
          bankName: c.bankAccount?.bankName ?? null, description: c.notes,
        }),
      })),
    ].sort((a, b) => a.row.chequeDate.getTime() - b.row.chequeDate.getTime());

    const totalSales = salesByDay.reduce((s, r) => s + n(r.total), 0);
    const totalPurchase = purchasesByDay.reduce((s, r) => s + n(r.total), 0);
    const receivable = n(outstandingSales._sum.totalAmount) - n(outstandingSales._sum.paidAmount)
      + (feeOutstanding ? n(feeOutstanding._sum.totalAmount) - n(feeOutstanding._sum.paidAmount) : 0);
    const payable = n(outstandingPurchases._sum.totalAmount) - n(outstandingPurchases._sum.paidAmount);

    const bgToday = nepalToday();
    const guarantees = {
      activeCount: activeBgs.length,
      activeAmount: round(activeBgs.reduce((s, b) => s + n(b.amount), 0)),
      expiring: activeBgs
        .map((b) => ({ ...b, amount: n(b.amount), daysLeft: daysUntil(b.expiryDateAd, bgToday) }))
        .filter((b) => b.daysLeft <= 30),
    };

    return {
      fiscalYear,
      guarantees,
      isSchool,
      kpis: {
        totalSales: round(totalSales),
        totalPurchase: round(totalPurchase),
        totalExpenses: round(totalExpenses),
        ...(isSchool ? { feeCollection: round(n(feeCollection?._sum.amount)) } : {}),
      },
      profitLoss: { income: round(income), expenses: round(allExpenses), netProfit: round(income - allExpenses) },
      expenseSplit: {
        fixed: round(fixed),
        variable: round(variable),
        byAccount: [...expenseByAccount.entries()]
          .map(([name, amount]) => ({ name, amount: round(amount) }))
          .filter((r) => r.amount !== 0)
          .sort((a, b) => b.amount - a.amount)
          .slice(0, 10),
      },
      cashInHand: round(n(cashAccount?.currentBalance)),
      bank: {
        total: round(banks.reduce((s, b) => s + n(b.currentBalance), 0)),
        accounts: banks.map((b) => ({ ...b, currentBalance: n(b.currentBalance) })),
      },
      ledgerSummary: {
        receivable: round(receivable),
        payable: round(payable),
        salesCount: salesByDay.reduce((s, r) => s + n(r.n), 0),
        purchaseCount: purchasesByDay.reduce((s, r) => s + n(r.n), 0),
        expenseCount,
        incomeAccounts: incomeAccts.length,
        expenseAccounts: expenseAccts.length,
      },
      monthly: [...monthly.values()]
        .sort((a, b) => a.month.localeCompare(b.month))
        .map((m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v]))),
      inventory: {
        totalItems: inventory.length,
        lowStockCount: lowStock.length,
        outOfStockCount: outOfStock.length,
        lowStockItems: lowStock.slice(0, 10).map((i) => ({ id: i.id, name: itemName(i), quantity: n(i.quantity), unit: i.unit, threshold: n(i.lowStockThreshold) })),
        outOfStockItems: outOfStock.slice(0, 10).map((i) => ({ id: i.id, name: itemName(i), unit: i.unit })),
        stockValue: round(inventory.reduce((s, i) => s + Math.max(0, n(i.quantity)) * n(i.unitSellingPrice), 0)),
        stockCostValue: round(inventory.reduce((s, i) => s + Math.max(0, n(i.quantity)) * n(i.unitPurchasePrice), 0)),
        soldValueFY: round(soldValueFY),
        topSelling,
        aging: aging.map((a) => ({ ...a, value: round(a.value) })),
        expiring,
      },
      quotations: {
        total: quotationCount,
        totalAmount: round(quotationAmount),
        byRemark,
      },
      tasks: {
        total: taskGroups.reduce((s, g) => s + g._count._all, 0),
        completed: taskCount('COMPLETED'),
        inProgress: taskCount('IN_PROGRESS'),
        incomplete: taskCount('PENDING'),
        cancelled: taskCount('CANCELLED'),
        overdue: overdueCount,
        active,
        appointments,
      },
      cashFlow: { inflow: round(inflow), outflow: round(outflow) },
      cheques: {
        receivable: reminders.filter((r) => r.receivable).map((r) => r.row),
        payable: reminders.filter((r) => !r.receivable).map((r) => r.row),
      },
    };
  }
}
