import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { adToBs, bsToAd } from '@easy-books/shared';

function dateRangeWhere(dateFrom?: string, dateTo?: string) {
  if (!dateFrom && !dateTo) return {};
  return {
    dateAd: {
      ...(dateFrom ? { gte: new Date(dateFrom) } : {}),
      ...(dateTo ? { lte: new Date(dateTo) } : {}),
    },
  };
}

const DEBIT_NORMAL_TYPES = new Set(['ASSET', 'EXPENSE']);

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  // A chronological journal — every voucher (Sales, Purchase, Payment, Payroll,
  // Cheque, Bank Guarantee, or a manual Transaction) reconstructed as
  // one row from its LedgerEntry pair, instead of showing each leg separately.
  // TRANSACTION_MEMO entries are excluded — they're single-sided vendor/customer
  // tracking, not a real posted voucher (see LedgerPostingService.postPartyLedgerLineTx).
  async getDayBook(companyId: string, dateFrom?: string, dateTo?: string) {
    if (!companyId) throw new BadRequestException('companyId is required');
    const entries = await this.prisma.ledgerEntry.findMany({
      where: {
        companyId,
        referenceType: { not: 'TRANSACTION_MEMO' },
        ...dateRangeWhere(dateFrom, dateTo),
      },
      include: { account: { select: { accountName: true } } },
      orderBy: [{ dateAd: 'asc' }, { createdAt: 'asc' }],
    });

    const vouchers = new Map<string, {
      dateAd: Date; dateBs: string | null; referenceType: string | null; referenceId: string | null;
      description: string | null; debitAccounts: string[]; creditAccounts: string[]; amount: number;
    }>();

    for (const e of entries) {
      const key = `${e.referenceType ?? 'NONE'}:${e.referenceId ?? e.id}`;
      if (!vouchers.has(key)) {
        vouchers.set(key, {
          dateAd: e.dateAd, dateBs: e.dateBs, referenceType: e.referenceType, referenceId: e.referenceId,
          description: e.description, debitAccounts: [], creditAccounts: [], amount: 0,
        });
      }
      const v = vouchers.get(key)!;
      if (Number(e.debit) > 0) { v.debitAccounts.push(e.account.accountName); v.amount = Math.max(v.amount, Number(e.debit)); }
      if (Number(e.credit) > 0) { v.creditAccounts.push(e.account.accountName); v.amount = Math.max(v.amount, Number(e.credit)); }
    }

    return [...vouchers.values()].map((v) => ({
      dateAd: v.dateAd,
      dateBs: v.dateBs,
      referenceType: v.referenceType,
      referenceId: v.referenceId,
      description: v.description,
      debitAccount: v.debitAccounts.join(', '),
      creditAccount: v.creditAccounts.join(', '),
      amount: v.amount,
    }));
  }

  // One account's entries (all, or whole days from–to) — works for a system
  // account (Cash in Hand, Rent...) or a party's own account. Like the P&L,
  // memo lines and year-end closing entries are left out, so an expense
  // account's entries for a year add up to its P&L figure.
  async getPartyStatement(companyId: string, accountId: string, dateFrom?: string, dateTo?: string) {
    if (!companyId) throw new BadRequestException('companyId is required');
    const account = await this.prisma.ledgerAccount.findFirst({ where: { id: accountId, companyId } });
    if (!account) throw new NotFoundException('Ledger account not found');

    const valid = (d?: string) => (d && !Number.isNaN(Date.parse(d)) ? d : undefined);
    const entries = await this.prisma.ledgerEntry.findMany({
      where: { companyId, accountId, referenceType: { notIn: ['TRANSACTION_MEMO', ...CLOSING_TYPES] }, ...dayWindow(valid(dateFrom), valid(dateTo)) },
      orderBy: [{ dateAd: 'asc' }, { createdAt: 'asc' }],
    });

    const totalDebit = entries.reduce((s, e) => s + Number(e.debit), 0);
    const totalCredit = entries.reduce((s, e) => s + Number(e.credit), 0);

    return {
      account: {
        id: account.id,
        name: account.accountName,
        type: account.accountType,
        openingBalance: Number(account.openingBalance),
        currentBalance: Number(account.currentBalance),
      },
      entries: entries.map((e) => ({
        id: e.id,
        dateAd: e.dateAd,
        dateBs: e.dateBs,
        description: e.description,
        debit: Number(e.debit),
        credit: Number(e.credit),
        balance: Number(e.balance),
        referenceType: e.referenceType,
      })),
      totalDebit,
      totalCredit,
    };
  }

  // ─── Statements by date ───────────────────────────────────────────────────────
  // Every statement below is built from LedgerEntry rows (the books), by date.
  // Single-sided vendor / customer memo lines are never real money and are left
  // out. Dates are whole days: from 00:00 of `from` up to the end of `to`.

  // Each account's net balance (in its own normal direction) from entries in a
  // date window; `withOpening` adds the account's opening balance (for
  // "as on a date" statements). `skip` leaves out reference types.
  private async balancesIn(companyId: string, opts: { from?: string; to?: string; withOpening?: boolean; skip?: string[] }) {
    if (!companyId) throw new BadRequestException('companyId is required');
    const grouped = await this.prisma.ledgerEntry.groupBy({
      by: ['accountId'],
      where: { companyId, referenceType: { notIn: ['TRANSACTION_MEMO', ...(opts.skip ?? [])] }, ...dayWindow(opts.from, opts.to) },
      _sum: { debit: true, credit: true },
    });
    const accounts = await this.prisma.ledgerAccount.findMany({ where: { companyId } });
    const sums = new Map(grouped.map((g) => [g.accountId, { debit: Number(g._sum.debit ?? 0), credit: Number(g._sum.credit ?? 0) }]));
    return accounts
      .map((account) => {
        const s = sums.get(account.id) ?? { debit: 0, credit: 0 };
        const debitNormal = DEBIT_NORMAL_TYPES.has(account.accountType);
        const opening = opts.withOpening ? Number(account.openingBalance) : 0;
        const net = round2(opening + (debitNormal ? s.debit - s.credit : s.credit - s.debit));
        return { account, debitNormal, net };
      })
      .filter((b) => Math.abs(b.net) >= 0.005);
  }

  // Profit & Loss for a period. Sales less returns, purchases less returns
  // (gross profit), then other income and expenses (net profit). Year-end
  // closing entries are left out: they move a year's profit to Retained
  // Earnings, they are not income or expense themselves.
  async getProfitAndLoss(companyId: string, from: string, to: string, compareFrom?: string, compareTo?: string) {
    requireRange(from, to);
    const current = await this.profitAndLoss(companyId, from, to);
    const previous = compareFrom && compareTo ? await this.profitAndLoss(companyId, compareFrom, compareTo) : null;
    return { ...current, previous };
  }

  private async profitAndLoss(companyId: string, from: string, to: string) {
    const balances = (await this.balancesIn(companyId, { from, to, skip: CLOSING_TYPES }))
      .filter((b) => b.account.accountType === 'INCOME' || b.account.accountType === 'EXPENSE');
    const row = (b: (typeof balances)[number], sign = 1) => ({ accountId: b.account.id, name: b.account.accountName, amount: round2(sign * b.net) });
    const named = (name: string) => balances.find((b) => b.account.accountName === name);
    const taken = new Set<string>();
    const pick = (name: string, sign = 1) => {
      const b = named(name);
      if (!b) return [];
      taken.add(b.account.id);
      return [row(b, sign)];
    };
    // Revenue: Sales Revenue less Sales Returns (an expense-type account).
    const revenue = [...pick('Sales Revenue'), ...pick('Sales Returns', -1)];
    // Cost of purchases: Purchase Expenses less Purchase Returns (an income-type account).
    const purchases = [...pick('Purchase Expenses'), ...pick('Purchase Returns', -1)];
    // Stock: what was on the shelf at the start, what was added as opening
    // stock during the period, and what is left at the end (at purchase price).
    // Cost of goods sold = opening stock + purchases + stock added − closing stock.
    const stock = await this.stockForPeriod(companyId, from, to);
    const otherIncome = balances.filter((b) => b.account.accountType === 'INCOME' && !taken.has(b.account.id)).map((b) => row(b));
    const expenses = balances.filter((b) => b.account.accountType === 'EXPENSE' && !taken.has(b.account.id)).map((b) => row(b));
    const sum = (rows: { amount: number }[]) => round2(rows.reduce((s, r) => s + r.amount, 0));
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    const netRevenue = sum(revenue);
    const netPurchases = sum(purchases);
    const costOfGoodsSold = round2(stock.opening + netPurchases + stock.added - stock.closing);
    const grossProfit = round2(netRevenue - costOfGoodsSold);
    const totalOtherIncome = sum(otherIncome);
    const totalExpenses = sum(expenses);
    return {
      from, to,
      revenue, netRevenue,
      purchases, netPurchases,
      stock, costOfGoodsSold,
      grossProfit,
      otherIncome: otherIncome.sort(byName), totalOtherIncome,
      expenses: expenses.sort((a, b) => b.amount - a.amount), totalExpenses,
      netProfit: round2(grossProfit + totalOtherIncome - totalExpenses),
    };
  }

  // Profit month by month (BS months) for the charts.
  async getMonthlyProfit(companyId: string, from: string, to: string) {
    requireRange(from, to);
    const entries = await this.prisma.ledgerEntry.findMany({
      where: { companyId, referenceType: { notIn: ['TRANSACTION_MEMO', ...CLOSING_TYPES] }, ...dayWindow(from, to), account: { accountType: { in: ['INCOME', 'EXPENSE'] } } },
      select: { dateAd: true, dateBs: true, debit: true, credit: true, account: { select: { accountType: true } } },
    });
    const months = new Map<string, { month: string; income: number; expense: number }>();
    for (const e of entries) {
      const month = (e.dateBs ?? adToBs(e.dateAd)).slice(0, 7);
      const m = months.get(month) ?? { month, income: 0, expense: 0 };
      if (e.account.accountType === 'INCOME') m.income += Number(e.credit) - Number(e.debit);
      else m.expense += Number(e.debit) - Number(e.credit);
      months.set(month, m);
    }
    // Each month's expense counts stock the same way as the P&L: purchases
    // turn into cost only when the goods leave the shelf.
    const out: { month: string; income: number; expense: number; profit: number }[] = [];
    for (const m of [...months.values()].sort((a, b) => a.month.localeCompare(b.month))) {
      const [y, mm] = m.month.split('-').map(Number);
      const next = mm === 12 ? `${y + 1}-01-01` : `${y}-${String(mm + 1).padStart(2, '0')}-01`;
      const start = bsDayIso(`${m.month}-01`);
      const end = new Date(`${bsDayIso(next)}T00:00:00Z`);
      end.setUTCDate(end.getUTCDate() - 1);
      const stock = await this.stockForPeriod(companyId, start, end.toISOString().slice(0, 10));
      const expense = round2(m.expense + stock.opening + stock.added - stock.closing);
      out.push({ month: m.month, income: round2(m.income), expense, profit: round2(m.income - expense) });
    }
    return out;
  }

  // All accounts with their debit / credit balance as on a date.
  async getTrialBalance(companyId: string, asOf?: string) {
    const balances = await this.balancesIn(companyId, { to: asOf, withOpening: true });
    const rows = balances
      .map(({ account, debitNormal, net }) => ({
        accountId: account.id,
        accountName: account.accountName,
        accountType: account.accountType,
        debit: round2(debitNormal ? Math.max(net, 0) : Math.max(-net, 0)),
        credit: round2(debitNormal ? Math.max(-net, 0) : Math.max(net, 0)),
      }))
      .sort((a, b) => TYPE_ORDER.indexOf(a.accountType) - TYPE_ORDER.indexOf(b.accountType) || a.accountName.localeCompare(b.accountName));
    const totalDebit = round2(rows.reduce((s, r) => s + r.debit, 0));
    const totalCredit = round2(rows.reduce((s, r) => s + r.credit, 0));
    return { asOf: asOf ?? null, rows, totalDebit, totalCredit, balanced: Math.abs(totalDebit - totalCredit) < 0.01 };
  }

  // Assets = Liabilities + Equity as on a date. Profit not yet closed into
  // Retained Earnings (this year's, or any year never closed) shows as its
  // own equity line, so the two sides always meet.
  async getBalanceSheet(companyId: string, asOf?: string, compareAsOf?: string) {
    const current = await this.balanceSheet(companyId, asOf);
    const previous = compareAsOf ? await this.balanceSheet(companyId, compareAsOf) : null;
    return { ...current, previous };
  }

  private async balanceSheet(companyId: string, asOf?: string) {
    const balances = await this.balancesIn(companyId, { to: asOf, withOpening: true });
    const rows = (type: string) => balances
      .filter((b) => b.account.accountType === type)
      .map((b) => ({ accountId: b.account.id, accountName: b.account.accountName, balance: b.net }))
      .sort((a, b) => assetOrder(a.accountName) - assetOrder(b.accountName) || a.accountName.localeCompare(b.accountName));
    const total = (list: { balance: number }[]) => round2(list.reduce((s, r) => s + r.balance, 0));
    // Stock on the shelf (at purchase price) replaces the "Opening Stock"
    // account; the difference is profit the purchases-as-expense books miss.
    const stockValue = await this.stockValueAt(companyId, asOf ?? todayNepal());
    const openingStockAccount = balances.find((b) => b.account.accountName === 'Opening Stock')?.net ?? 0;
    const assets = rows('ASSET').filter((r) => r.accountName !== 'Opening Stock');
    if (stockValue > 0.005) assets.push({ accountId: 'stock-in-hand', accountName: 'Stock in hand', balance: stockValue });
    assets.sort((a, b) => assetOrder(a.accountName) - assetOrder(b.accountName) || a.accountName.localeCompare(b.accountName));
    const liabilities = rows('LIABILITY');
    const equity = rows('EQUITY');
    const income = balances.filter((b) => b.account.accountType === 'INCOME').reduce((s, b) => s + b.net, 0);
    const expense = balances.filter((b) => b.account.accountType === 'EXPENSE').reduce((s, b) => s + b.net, 0);
    // Profit not closed yet, counting stock still on the shelf.
    const retainedEarnings = round2(income - expense + stockValue - openingStockAccount);
    const totalAssets = total(assets);
    const totalLiabilities = total(liabilities);
    const totalEquity = total(equity);
    const totalLiabilitiesAndEquity = round2(totalLiabilities + totalEquity + retainedEarnings);
    return {
      asOf: asOf ?? null,
      assets, totalAssets,
      liabilities, totalLiabilities,
      equity, totalEquity,
      retainedEarnings,
      totalLiabilitiesAndEquity,
      balanced: Math.abs(totalAssets - totalLiabilitiesAndEquity) < 0.01,
    };
  }

  // ─── Stock valuation ─────────────────────────────────────────────────────────
  // Stock on a day = each item's quantity then × its purchase price (the
  // latest one). The quantity then is today's quantity less every logged
  // stock move after that day (purchases, sales, returns, adjustments).
  private async stockValueAt(companyId: string, day: string) {
    const items = await this.prisma.inventoryItem.findMany({
      where: { companyId },
      select: { id: true, quantity: true, unitPurchasePrice: true, deletedAt: true },
    });
    if (!items.length) return 0;
    const after = new Date(`${day.slice(0, 10)}T00:00:00Z`);
    after.setUTCDate(after.getUTCDate() + 1);
    const later = await this.prisma.inventoryAdjustment.groupBy({
      by: ['inventoryItemId'],
      where: { companyId, dateAd: { gte: after } },
      _sum: { quantityChange: true },
    });
    const laterBy = new Map(later.map((l) => [l.inventoryItemId, Number(l._sum.quantityChange ?? 0)]));
    let value = 0;
    for (const item of items) {
      if (item.deletedAt && item.deletedAt < after) continue; // gone by then
      const qty = Number(item.quantity) - (laterBy.get(item.id) ?? 0);
      if (qty > 0) value += qty * Number(item.unitPurchasePrice);
    }
    return round2(value);
  }

  // Stock for a P&L period: at the start (end of the day before), opening
  // stock entered during it (items added with stock already on the shelf),
  // and at the end.
  private async stockForPeriod(companyId: string, from: string, to: string) {
    const dayBefore = new Date(`${from.slice(0, 10)}T00:00:00Z`);
    dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
    const [opening, closing, added] = await Promise.all([
      this.stockValueAt(companyId, dayBefore.toISOString().slice(0, 10)),
      this.stockValueAt(companyId, to),
      this.prisma.ledgerEntry.aggregate({
        where: { companyId, referenceType: 'OPENING_STOCK', account: { accountName: 'Opening Stock' }, ...dayWindow(from, to) },
        _sum: { debit: true, credit: true },
      }),
    ]);
    return { opening, added: round2(Number(added._sum.debit ?? 0) - Number(added._sum.credit ?? 0)), closing };
  }

  // Cash flow for a period (direct method). Cash = Cash in Hand, every bank and
  // wallet account (each company bank has its own), and the shared Bank
  // Account / Digital Wallet. A cheque counts when it clears (that is when it
  // reaches the bank). Each voucher's cash movement is split over its other
  // legs by amount and grouped by what they were for: the account's
  // cash-flow tag (Fixed Assets = investing), else owner's equity = financing,
  // else operating. Moves between two cash accounts (cash deposited in the
  // bank) are not cash flow.
  async getCashFlowStatement(companyId: string, dateFrom?: string, dateTo?: string) {
    if (!companyId) throw new BadRequestException('companyId is required');
    const banks = await this.prisma.bankAccount.findMany({ where: { companyId, ledgerAccountId: { not: null } }, select: { ledgerAccountId: true } });
    const named = await this.prisma.ledgerAccount.findMany({
      where: { companyId, isSystem: true, accountType: 'ASSET', accountName: { in: ['Cash in Hand', 'Bank Account', 'Digital Wallet'] } },
      select: { id: true },
    });
    const cashIds = [...new Set([...named.map((a) => a.id), ...banks.map((b) => b.ledgerAccountId!)])];
    const empty = { from: dateFrom ?? null, to: dateTo ?? null, operating: 0, investing: 0, financing: 0, netChange: 0, openingCash: 0, openingBalances: 0, closingCash: 0, lines: { OPERATING: [], INVESTING: [], FINANCING: [] } };
    if (!cashIds.length) return empty;

    const cashAt = async (before?: string, upTo?: string) => {
      const sums = await this.prisma.ledgerEntry.aggregate({
        where: { companyId, accountId: { in: cashIds }, referenceType: { not: 'TRANSACTION_MEMO' }, ...(before ? { dateAd: { lt: utcDay(before) } } : dayWindow(undefined, upTo)) },
        _sum: { debit: true, credit: true },
      });
      const opening = (await this.prisma.ledgerAccount.findMany({ where: { id: { in: cashIds } }, select: { openingBalance: true } }))
        .reduce((s, a) => s + Number(a.openingBalance), 0);
      return round2(opening + Number(sums._sum.debit ?? 0) - Number(sums._sum.credit ?? 0));
    };
    const openingCash = dateFrom ? await cashAt(dateFrom) : round2((await this.prisma.ledgerAccount.findMany({ where: { id: { in: cashIds } }, select: { openingBalance: true } })).reduce((s, a) => s + Number(a.openingBalance), 0));
    const closingCash = await cashAt(undefined, dateTo);

    const cashEntries = await this.prisma.ledgerEntry.findMany({
      where: { companyId, accountId: { in: cashIds }, referenceType: { not: 'TRANSACTION_MEMO' }, ...dayWindow(dateFrom, dateTo) },
      select: { id: true, referenceType: true, referenceId: true, debit: true, credit: true },
    });
    // Cash movement per voucher.
    const vouchers = new Map<string, { referenceType: string | null; referenceId: string | null; movement: number }>();
    for (const e of cashEntries) {
      const key = e.referenceType && e.referenceId ? `${e.referenceType}:${e.referenceId}` : `entry:${e.id}`;
      const v = vouchers.get(key) ?? { referenceType: e.referenceType, referenceId: e.referenceId, movement: 0 };
      v.movement += Number(e.debit) - Number(e.credit);
      vouchers.set(key, v);
    }
    const pairs = [...vouchers.values()].filter((v) => v.referenceType && v.referenceId).map((v) => ({ referenceType: v.referenceType!, referenceId: v.referenceId! }));
    const legs = pairs.length ? await this.prisma.ledgerEntry.findMany({
      where: { companyId, OR: pairs, accountId: { notIn: cashIds }, referenceType: { not: 'TRANSACTION_MEMO' } },
      select: { referenceType: true, referenceId: true, debit: true, credit: true, account: { select: { accountName: true, accountType: true, cashFlowActivity: true } } },
    }) : [];
    const legsBy = new Map<string, typeof legs>();
    for (const l of legs) {
      const key = `${l.referenceType}:${l.referenceId}`;
      legsBy.set(key, [...(legsBy.get(key) ?? []), l]);
    }

    type Activity = 'OPERATING' | 'INVESTING' | 'FINANCING';
    // Paying (or getting a refund on) a fixed asset's bill is investing, not paying a supplier.
    const isPayment = (t: string | null) => t === 'PAYMENT' || t === 'PAYMENT_VOID';
    const paymentIds = [...vouchers.values()].filter((v) => isPayment(v.referenceType) && v.referenceId).map((v) => v.referenceId!);
    const assetPayments = new Set(paymentIds.length
      ? (await this.prisma.payment.findMany({ where: { companyId, id: { in: paymentIds }, purchaseOrder: { isFixedAsset: true } }, select: { id: true } })).map((p) => p.id)
      : []);
    const lines = new Map<string, { activity: Activity; label: string; amount: number }>();
    // Balances typed in when the books were started (a bank's opening balance,
    // cash brought in against Opening Balance Equity) are not money that came
    // in during the period: they are shown with the cash at the start.
    let openingBalances = 0;
    const onlyOpeningEquity = (key: string) => {
      const others = (legsBy.get(key) ?? []).filter((l) => Math.abs(Number(l.debit) - Number(l.credit)) > 0.005);
      return others.length > 0 && others.every((l) => l.account.accountName === 'Opening Balance Equity');
    };
    for (const [key, v] of vouchers) {
      if (Math.abs(v.movement) < 0.005) continue; // e.g. cash deposited in the bank
      if (v.referenceType === 'BANK_OPENING' || onlyOpeningEquity(key)) {
        openingBalances += v.movement;
        continue;
      }
      if (isPayment(v.referenceType) && assetPayments.has(v.referenceId!)) {
        add(lines, 'INVESTING', cashLabel('Fixed Assets'), v.movement);
        continue;
      }
      // A return's refund is one line, whatever else the note booked.
      if (v.referenceType === 'CREDIT_NOTE' || v.referenceType === 'DEBIT_NOTE') {
        add(lines, 'OPERATING', v.referenceType === 'CREDIT_NOTE' ? 'Refunds to customers' : 'Refunds from suppliers', v.movement);
        continue;
      }
      // The voucher's other accounts, netted, on the opposite side of the cash
      // (cash in ↔ credited accounts, cash out ↔ debited accounts).
      const net = new Map<string, { account: (typeof legs)[number]['account']; amount: number }>();
      for (const l of legsBy.get(key) ?? []) {
        const n = net.get(l.account.accountName) ?? { account: l.account, amount: 0 };
        n.amount += Number(l.debit) - Number(l.credit);
        net.set(l.account.accountName, n);
      }
      const opposite = [...net.values()].filter((n) => (v.movement > 0 ? n.amount < -0.005 : n.amount > 0.005));
      const totalWeight = opposite.reduce((s, n) => s + Math.abs(n.amount), 0);
      if (!opposite.length || totalWeight === 0) {
        add(lines, 'OPERATING', 'Other', v.movement);
        continue;
      }
      for (const n of opposite) {
        // A guarantee's margin is money parked with the bank, returned when the
        // guarantee ends — investing, not day-to-day trading.
        const activity = (n.account.cashFlowActivity as Activity | null)
          ?? (n.account.accountName === 'BG Margin (held by bank)' ? 'INVESTING' : n.account.accountType === 'EQUITY' ? 'FINANCING' : 'OPERATING');
        add(lines, activity, cashLabel(n.account.accountName), v.movement * (Math.abs(n.amount) / totalWeight));
      }
    }
    const grouped = { OPERATING: [] as { label: string; amount: number }[], INVESTING: [] as { label: string; amount: number }[], FINANCING: [] as { label: string; amount: number }[] };
    for (const l of lines.values()) {
      if (Math.abs(l.amount) >= 0.005) grouped[l.activity].push({ label: l.label, amount: round2(l.amount) });
    }
    for (const k of Object.keys(grouped) as Activity[]) grouped[k].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    const total = (k: Activity) => round2(grouped[k].reduce((s, l) => s + l.amount, 0));
    const operating = total('OPERATING');
    const investing = total('INVESTING');
    const financing = total('FINANCING');
    return {
      from: dateFrom ?? null, to: dateTo ?? null,
      operating, investing, financing,
      netChange: round2(operating + investing + financing),
      openingCash, openingBalances: round2(openingBalances), closingCash,
      lines: grouped,
    };
  }

  // VAT register for IRD (बिक्री / खरिद खाता): every sale and purchase bill in
  // the period with taxable amount and VAT, credit / debit notes as minus lines,
  // and VAT to pay (sales VAT − purchase VAT − VAT paid at customs). Exports
  // are zero-rated: their own column, with country and export declaration.
  //
  // Cancelled bills and notes (VAT Act s.29: kept, never deleted) stay in
  // their own period at full value (cancelled: true), and a minus line
  // (isCancellation: true) goes in the period they were cancelled — a period
  // already filed never changes. Notes cancelled before cancelledAt was kept
  // had their entries deleted, so they stay out, as before.
  //
  // 180-day rule (VAT Act s.17(9)): input VAT taken back from an unpaid bill
  // is a purchase line of VAT only (isVatReversal), in the period it was
  // booked (the day after the claim deadline); undone if the bill is later
  // cancelled. A return made with the VAT kept on the bill (vatRetained) is
  // taxable with no VAT — not an exempt supply.
  async getVatRegister(companyId: string, from: string, to: string) {
    requireRange(from, to);
    const window = dayWindow(from, to);
    const liveOrCancelled = { OR: [{ deletedAt: null }, { status: 'CANCELLED' as const }] };
    const noteKept = { OR: [{ status: { notIn: ['CANCELLED' as const, 'CLOSED' as const] } }, { status: 'CANCELLED' as const, cancelledAt: { not: null } }] };
    const cancelledIn = cancelWindow(from, to);
    const inPeriod = (at: Date | null) => !!at && nepalDayIso(at) >= from.slice(0, 10) && nepalDayIso(at) <= to.slice(0, 10);
    // Reversals booked inside the period: deadline + 1 day ∈ from…to.
    const reversalDeadlines = { gte: utcDay(from), lte: utcDay(to) };
    reversalDeadlines.gte.setUTCDate(reversalDeadlines.gte.getUTCDate() - 1);
    reversalDeadlines.lte.setUTCDate(reversalDeadlines.lte.getUTCDate() - 1);
    const [sales, creditNotes, purchases, debitNotes, cancelledSales, cancelledCredits, cancelledPurchases, cancelledDebits, vatReversals] = await Promise.all([
      this.prisma.salesOrder.findMany({ where: { companyId, ...liveOrCancelled, ...window }, orderBy: [{ dateAd: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.creditNote.findMany({ where: { companyId, ...noteKept, ...window }, include: { client: { select: { name: true, panVat: true } } }, orderBy: { dateAd: 'asc' } }),

      this.prisma.purchaseOrder.findMany({ where: { companyId, ...liveOrCancelled, ...window }, orderBy: [{ dateAd: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.debitNote.findMany({ where: { companyId, ...noteKept, ...window }, include: { vendor: { select: { name: true, panVat: true } } }, orderBy: { dateAd: 'asc' } }),

      this.prisma.salesOrder.findMany({ where: { companyId, status: 'CANCELLED', cancelledAt: cancelledIn } }),
      this.prisma.creditNote.findMany({ where: { companyId, status: 'CANCELLED', cancelledAt: cancelledIn }, include: { client: { select: { name: true, panVat: true } } } }),
      this.prisma.purchaseOrder.findMany({ where: { companyId, status: 'CANCELLED', cancelledAt: cancelledIn } }),
      this.prisma.debitNote.findMany({ where: { companyId, status: 'CANCELLED', cancelledAt: cancelledIn }, include: { vendor: { select: { name: true, panVat: true } } } }),
      this.prisma.purchaseOrder.findMany({ where: { companyId, vatCreditReversedAt: { not: null }, vatCreditReversedAmount: { gt: 0 }, vatCreditDeadline: reversalDeadlines } }),
    ]);
    // The bills the returns were against (they may be outside the period).
    const [noteSales, notePurchases] = await Promise.all([
      this.prisma.salesOrder.findMany({ where: { companyId, id: { in: [...creditNotes, ...cancelledCredits].map((c) => c.salesOrderId).filter((x): x is string => !!x) } }, select: { id: true, clientName: true, clientPanVat: true, invoiceNumber: true, isExport: true } }),
      this.prisma.purchaseOrder.findMany({ where: { companyId, id: { in: [...debitNotes, ...cancelledDebits].map((d) => d.purchaseOrderId).filter((x): x is string => !!x) } }, select: { id: true, vendorName: true, vendorPanVat: true, orderNumber: true } }),
    ]);
    const saleById = new Map(noteSales.map((x) => [x.id, x]));
    const purchaseById = new Map(notePurchases.map((x) => [x.id, x]));
    // taxedNoVat: a return with the VAT kept on the bill — taxable, VAT 0.
    // exemptPart: the VAT-exempt goods in it (a VAT bill's split); the rest
    // before VAT is taxable. Without it, a VAT document is all taxable and a
    // non-VAT one all exempt (returns are minus).
    const line = (date: Date, dateBs: string | null, number: string, party: string | null, pan: string | null, total: number, vat: number, extra: Record<string, unknown> = {}, taxedNoVat = false, exemptPart?: number) => {
      const taxed = vat !== 0 || taxedNoVat;
      const exempt = exemptPart !== undefined ? exemptPart : taxed ? 0 : total;
      const taxable = exemptPart !== undefined || taxed ? total - vat - exempt : 0;
      return {
        dateAd: date, dateBs: dateBs ?? adToBs(date), number, party: party ?? '', pan: pan ?? '',
        total: round2(total), taxable: round2(taxable), exempt: round2(exempt), export: 0, vat: round2(vat), ...extra,
      };
    };
    // A VAT bill saved with its split: its exempt lines (signed); else undefined.
    const billExempt = (b: { isVat: boolean; exemptAmount: unknown }, sign: 1 | -1) => (b.isVat && b.exemptAmount != null ? sign * Number(b.exemptAmount) : undefined);
    // A note on a VAT bill: its exempt goods (signed); undefined on a non-VAT bill.
    const noteExempt = (x: { vatAmount: unknown; vatRetained: boolean; exemptAmount: unknown }, sign: 1 | -1) =>
      (Number(x.vatAmount) !== 0 || x.vatRetained || Number(x.exemptAmount) > 0 ? sign * Number(x.exemptAmount) : undefined);
    // An export (or a return of one): zero-rated, not exempt.
    const asExport = <T extends { exempt: number }>(row: T, extra: Record<string, unknown> = {}) => ({ ...row, exempt: 0, export: row.exempt, ...extra });
    // sign: 1 = the document itself; -1 = its cancellation line, dated the cancel day.
    const saleRow = (s: (typeof sales)[number], sign: 1 | -1) => {
      const cancelLine = sign === -1 ? { isCancellation: true, cancelReason: s.cancelReason } : {};
      const row = sign === 1
        ? line(s.dateAd, s.dateBs, s.invoiceNumber, s.clientName, s.clientPanVat, Number(s.totalAmount), Number(s.vatAmount), s.status === 'CANCELLED' ? { cancelled: true } : {}, false, billExempt(s, 1))
        : line(nepalDayDate(s.cancelledAt!), null, s.invoiceNumber, s.clientName, s.clientPanVat, -Number(s.totalAmount), -Number(s.vatAmount), cancelLine, false, billExempt(s, -1));
      return s.isExport
        ? asExport(row, { exportCountry: s.exportCountry, exportDeclarationNumber: s.exportDeclarationNumber, exportDeclarationDate: s.exportDeclarationDate })
        : row;
    };
    const creditRow = (c: (typeof creditNotes)[number], sign: 1 | -1) => {
      const bill = c.salesOrderId ? saleById.get(c.salesOrderId) : undefined; // a walk-in sale has no client record
      const party = c.client?.name ?? bill?.clientName ?? null;
      const pan = c.client?.panVat ?? bill?.clientPanVat ?? null;
      const extra = { isReturn: true, against: bill?.invoiceNumber ?? null, ...(c.vatRetained ? { vatRetained: true } : {}) };
      const row = sign === 1
        ? line(c.dateAd, c.dateBs, c.creditNoteNumber, party, pan, -Number(c.amount), -Number(c.vatAmount), { ...extra, ...(c.status === 'CANCELLED' ? { cancelled: true } : {}) }, c.vatRetained, noteExempt(c, -1))
        : line(nepalDayDate(c.cancelledAt!), null, c.creditNoteNumber, party, pan, Number(c.amount), Number(c.vatAmount), { ...extra, isCancellation: true, cancelReason: c.cancelReason }, c.vatRetained, noteExempt(c, 1));
      return bill?.isExport ? asExport(row) : row;
    };
    const salesRows = [
      ...sales.map((s) => saleRow(s, 1)),
      ...creditNotes.map((c) => creditRow(c, 1)),
      ...cancelledSales.filter((s) => inPeriod(s.cancelledAt)).map((s) => saleRow(s, -1)),
      ...cancelledCredits.filter((c) => inPeriod(c.cancelledAt)).map((c) => creditRow(c, -1)),
    ].sort((a, b) => a.dateAd.getTime() - b.dateAd.getTime());
    const purchaseRow = (p: (typeof purchases)[number], sign: 1 | -1) => {
      const number = p.vendorBillNumber || p.orderNumber;
      return sign === 1
        ? line(p.dateAd, p.dateBs, number, p.vendorName, p.vendorPanVat, Number(p.totalAmount), Number(p.vatAmount), { ourNumber: p.orderNumber, customsVat: round2(Number(p.customsVat ?? 0)), ...(p.status === 'CANCELLED' ? { cancelled: true } : {}) }, false, billExempt(p, 1))
        : line(nepalDayDate(p.cancelledAt!), null, number, p.vendorName, p.vendorPanVat, -Number(p.totalAmount), -Number(p.vatAmount), { ourNumber: p.orderNumber, customsVat: -round2(Number(p.customsVat ?? 0)), isCancellation: true, cancelReason: p.cancelReason }, false, billExempt(p, -1));
    };
    const debitRow = (d: (typeof debitNotes)[number], sign: 1 | -1) => {
      const bill = d.purchaseOrderId ? purchaseById.get(d.purchaseOrderId) : undefined;
      const party = d.vendor?.name ?? bill?.vendorName ?? null;
      const pan = d.vendor?.panVat ?? bill?.vendorPanVat ?? null;
      const extra = { isReturn: true, customsVat: 0, against: bill?.orderNumber ?? null, ...(d.vatRetained ? { vatRetained: true } : {}) };
      return sign === 1
        ? line(d.dateAd, d.dateBs, d.debitNoteNumber, party, pan, -Number(d.amount), -Number(d.vatAmount), { ...extra, ...(d.status === 'CANCELLED' ? { cancelled: true } : {}) }, d.vatRetained, noteExempt(d, -1))
        : line(nepalDayDate(d.cancelledAt!), null, d.debitNoteNumber, party, pan, Number(d.amount), Number(d.vatAmount), { ...extra, isCancellation: true, cancelReason: d.cancelReason }, d.vatRetained, noteExempt(d, 1));
    };
    // Lost input VAT: VAT only (no amount), minus; its undoing (bill cancelled) plus.
    const reversalRow = (p: (typeof vatReversals)[number], sign: 1 | -1) => {
      const vat = Number(p.vatCreditReversedAmount);
      const date = sign === 1 ? new Date(p.vatCreditDeadline!.getTime() + 86_400_000) : nepalDayDate(p.cancelledAt!);
      return {
        dateAd: date, dateBs: adToBs(date), number: p.vendorBillNumber || p.orderNumber, party: p.vendorName, pan: p.vendorPanVat ?? '',
        total: 0, taxable: 0, exempt: 0, export: 0, vat: round2(-sign * vat), customsVat: 0,
        ourNumber: p.orderNumber, isVatReversal: true, deadline: p.vatCreditDeadline,
        ...(sign === -1 ? { isCancellation: true, cancelReason: p.cancelReason } : {}),
      };
    };
    const purchaseRows = [
      ...purchases.map((p) => purchaseRow(p, 1)),
      ...debitNotes.map((d) => debitRow(d, 1)),
      ...cancelledPurchases.filter((p) => inPeriod(p.cancelledAt)).map((p) => purchaseRow(p, -1)),
      ...cancelledDebits.filter((d) => inPeriod(d.cancelledAt)).map((d) => debitRow(d, -1)),
      ...vatReversals.map((p) => reversalRow(p, 1)),
      ...cancelledPurchases.filter((p) => inPeriod(p.cancelledAt) && p.vatCreditReversedAt && Number(p.vatCreditReversedAmount) > 0).map((p) => reversalRow(p, -1)),
    ].sort((a, b) => a.dateAd.getTime() - b.dateAd.getTime());
    const sum = (rows: Record<string, unknown>[], k: string) => round2(rows.reduce((s, r) => s + Number(r[k] ?? 0), 0));
    const salesTotals = { total: sum(salesRows, 'total'), taxable: sum(salesRows, 'taxable'), exempt: sum(salesRows, 'exempt'), export: sum(salesRows, 'export'), vat: sum(salesRows, 'vat') };
    const purchaseTotals = { total: sum(purchaseRows, 'total'), taxable: sum(purchaseRows, 'taxable'), exempt: sum(purchaseRows, 'exempt'), vat: sum(purchaseRows, 'vat'), customsVat: sum(purchaseRows, 'customsVat') };
    return {
      from, to,
      sales: salesRows, salesTotals,
      purchases: purchaseRows, purchaseTotals,
      vatPayable: round2(salesTotals.vat - purchaseTotals.vat - purchaseTotals.customsVat),
    };
  }
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
// Year-end closing / reopening entries: not income or expense of the year.
const CLOSING_TYPES = ['FISCAL_YEAR_CLOSE', 'FISCAL_YEAR_CLOSE_REOPEN'];
const TYPE_ORDER = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'];
const utcDay = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`);
// A BS date's AD day 'YYYY-MM-DD' (bsToAd gives local midnight: read its local calendar day).
const bsDayIso = (bs: string) => {
  const d = bsToAd(bs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const todayNepal = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());

// The Nepal calendar day of a moment, as 'YYYY-MM-DD' / as that day's UTC midnight.
const nepalDayIso = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(at);
const nepalDayDate = (at: Date) => utcDay(nepalDayIso(at));
// Moments that can fall on a Nepal day inside from…to (a day either side;
// the exact Nepal day is checked after).
function cancelWindow(from: string, to: string) {
  const start = utcDay(from);
  start.setUTCDate(start.getUTCDate() - 1);
  const end = utcDay(to);
  end.setUTCDate(end.getUTCDate() + 2);
  return { gte: start, lt: end };
}

// Whole days: from the start of `from` to the end of `to`.
function dayWindow(from?: string, to?: string) {
  if (!from && !to) return {};
  const end = to ? utcDay(to) : null;
  if (end) end.setUTCDate(end.getUTCDate() + 1);
  return { dateAd: { ...(from ? { gte: utcDay(from) } : {}), ...(end ? { lt: end } : {}) } };
}

function requireRange(from?: string, to?: string) {
  if (!from || !to || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) throw new BadRequestException('Choose the period (from and to dates)');
  if (from.slice(0, 10) > to.slice(0, 10)) throw new BadRequestException("The period's start can't be after its end");
}

// Money first, then what is owed to us, then the rest; fixed assets with their depreciation last.
function assetOrder(name: string) {
  if (/cash|bank|wallet|\(\w+\)$/i.test(name)) return 0;
  if (/receivable|cheques in hand/i.test(name)) return 1;
  if (/stock in hand/i.test(name)) return 2;
  if (/fixed assets|accumulated depreciation/i.test(name)) return 3;
  return 2;
}

// What a cash movement was for, in words people use.
function cashLabel(account: string) {
  const labels: Record<string, string> = {
    'Accounts Receivable': 'Received from customers',
    'Accounts Payable': 'Paid to suppliers',
    'Salary Payable': 'Salaries paid',
    'Cheques in Hand': 'Customer cheques cleared',
    'Cheques Issued (not cleared)': 'Our cheques cashed',
    'Tax Payable': 'Salary tax deposited',
    'TDS Payable': 'TDS deposited',
    'Fixed Assets': 'Fixed assets bought / sold',
    "Owner's Capital": 'Money put in by the owner',
    "Owner's Drawings": 'Money taken by the owner',
    'Opening Balance Equity': 'Opening balance',
  };
  return labels[account] ?? account;
}

function add(lines: Map<string, { activity: 'OPERATING' | 'INVESTING' | 'FINANCING'; label: string; amount: number }>, activity: 'OPERATING' | 'INVESTING' | 'FINANCING', label: string, amount: number) {
  const key = `${activity}:${label}`;
  const l = lines.get(key) ?? { activity, label, amount: 0 };
  l.amount += amount;
  lines.set(key, l);
}
