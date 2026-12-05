import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { adToBs, bsToAd } from '@easy-books/shared';
import { withDue } from '../../../core/utils/bills-due';

// The Reports page charts, worked out from the bills, payments and stock (money
// added as numbers, returns taken off, bounced cheques left out), in Nepal's
// calendar. Period charts use [from, to]; who-owes-whom and slow stock are as
// of today.
//   receivables / payables — unpaid bills by how late they are (after returns and TDS)
//   topCustomers / topSuppliers — bills in the period, after returns, without VAT
//   salesByMonth — this fiscal year vs the one before, by BS month (after returns, without VAT)
//   bestItems — sold in the period, returned quantities taken off
//   latePayers — average days from bill to payment, payments in the period
//   quotations — made in the period: still open, turned into a sale, expired, cancelled
//   slowStock — items on the shelf with no sale for 90 days, at purchase price
const n = (v: unknown) => Number(v ?? 0);
const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const dayNo = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const todayNepal = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());
// bsToAd gives local midnight: read its local calendar day.
const bsDayIso = (bs: string) => {
  const d = bsToAd(bs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayBefore = (isoDay: string) => new Date(Date.parse(`${isoDay}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const span = (from: string, to: string) => ({ gte: new Date(`${from}T00:00:00Z`), lt: new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000) });
// Sales or purchase before VAT, after returns.
const netOfVat = (b: { totalAmount: unknown; vatAmount: unknown; returnedAmount: unknown; returnedVat: unknown }) =>
  round2(n(b.totalAmount) - n(b.vatAmount) - (n(b.returnedAmount) - n(b.returnedVat)));

export const AGING_BUCKETS = ['NOT_DUE', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS'] as const;
const bucketOf = (daysLate: number) =>
  daysLate <= 0 ? 'NOT_DUE' : daysLate <= 30 ? 'D1_30' : daysLate <= 60 ? 'D31_60' : daysLate <= 90 ? 'D61_90' : 'D90_PLUS';
export const SLOW_STOCK_DAYS = 90;

@Injectable()
export class BusinessAnalysisService {
  constructor(private readonly prisma: PrismaService) {}

  async analysis(companyId: string, from: string, to: string) {
    if (!companyId) throw new BadRequestException('companyId is required');
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!day.test(from ?? '') || !day.test(to ?? '') || from > to) throw new BadRequestException('Choose a period: from and to dates (from before to)');
    const today = todayNepal();
    const [receivables, payables, topCustomers, topSuppliers, salesByMonth, bestItems, latePayers, quotations, slowStock] = await Promise.all([
      this.aging(companyId, 'SALES', today),
      this.aging(companyId, 'PURCHASE', today),
      this.topParties(companyId, 'SALES', from, to),
      this.topParties(companyId, 'PURCHASE', from, to),
      this.salesByMonth(companyId, to),
      this.bestItems(companyId, from, to),
      this.latePayers(companyId, from, to),
      this.quotations(companyId, from, to, today),
      this.slowStock(companyId, today),
    ]);
    return { from, to, today, receivables, payables, topCustomers, topSuppliers, salesByMonth, bestItems, latePayers, quotations, slowStock };
  }

  // Unpaid bills by how late they are today: from the due date, or the bill
  // date when it has none.
  private async aging(companyId: string, kind: 'SALES' | 'PURCHASE', today: string) {
    const select = { id: true, dateAd: true, dueDate: true, totalAmount: true, paidAmount: true, tdsAmount: true, tdsWithheld: true, returnedAmount: true } as const;
    const bills = kind === 'SALES'
      ? (await this.prisma.salesOrder.findMany({ where: { companyId, deletedAt: null }, select: { ...select, clientName: true } })).map(({ clientName, ...b }) => ({ ...b, party: clientName }))
      : (await this.prisma.purchaseOrder.findMany({ where: { companyId, deletedAt: null }, select: { ...select, vendorName: true } })).map(({ vendorName, ...b }) => ({ ...b, party: vendorName }));
    const open = withDue(bills, today).map((b) => ({ ...b, daysLate: dayNo(today) - dayNo(iso(b.dueDate ?? b.dateAd)) }));
    const buckets = AGING_BUCKETS.map((key) => {
      const rows = open.filter((b) => bucketOf(b.daysLate) === key);
      return { key, count: rows.length, amount: round2(rows.reduce((s, b) => s + b.due, 0)) };
    });
    // The parties owing the most that is already late.
    const late = new Map<string, { name: string; amount: number; daysLate: number }>();
    for (const b of open.filter((x) => x.daysLate > 0)) {
      const p = late.get(b.party) ?? { name: b.party, amount: 0, daysLate: 0 };
      p.amount = round2(p.amount + b.due);
      p.daysLate = Math.max(p.daysLate, b.daysLate);
      late.set(b.party, p);
    }
    return {
      buckets,
      total: round2(open.reduce((s, b) => s + b.due, 0)),
      late: [...late.values()].sort((a, b) => b.amount - a.amount).slice(0, 5),
    };
  }

  private async topParties(companyId: string, kind: 'SALES' | 'PURCHASE', from: string, to: string) {
    const where = { companyId, deletedAt: null, dateAd: span(from, to) };
    const select = { totalAmount: true, vatAmount: true, returnedAmount: true, returnedVat: true } as const;
    const bills = kind === 'SALES'
      ? (await this.prisma.salesOrder.findMany({ where, select: { ...select, clientId: true, clientName: true } })).map((b) => ({ ...b, key: b.clientId ?? b.clientName.trim().toLowerCase(), name: b.clientName }))
      : (await this.prisma.purchaseOrder.findMany({ where, select: { ...select, vendorId: true, vendorName: true } })).map((b) => ({ ...b, key: b.vendorId ?? b.vendorName.trim().toLowerCase(), name: b.vendorName }));
    const by = new Map<string, { name: string; amount: number; bills: number }>();
    for (const b of bills) {
      const p = by.get(b.key) ?? { name: b.name, amount: 0, bills: 0 };
      p.amount = round2(p.amount + netOfVat(b));
      p.bills += 1;
      by.set(b.key, p);
    }
    return [...by.values()].filter((p) => p.amount > 0.005).sort((a, b) => b.amount - a.amount).slice(0, 10);
  }

  // The fiscal year `to` falls in, and the one before, month by month (Shrawan first).
  private async salesByMonth(companyId: string, to: string) {
    const [y, m] = adToBs(new Date(`${to}T00:00:00Z`)).split('-').map(Number);
    const start = m >= 4 ? y : y - 1;
    const label = (s: number) => `${s}-${String(s + 1).slice(-2)}`;
    const rangeFrom = bsDayIso(`${start - 1}-04-01`);
    const rangeTo = dayBefore(bsDayIso(`${start + 1}-04-01`));
    const bills = await this.prisma.salesOrder.findMany({
      where: { companyId, deletedAt: null, dateAd: span(rangeFrom, rangeTo) },
      select: { dateAd: true, dateBs: true, totalAmount: true, vatAmount: true, returnedAmount: true, returnedVat: true },
    });
    const order = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3];
    const months = order.map((month) => ({ month, thisYear: 0, lastYear: 0 }));
    for (const b of bills) {
      const [by, bm] = (b.dateBs || adToBs(b.dateAd)).split('-').map(Number);
      const fyStart = bm >= 4 ? by : by - 1;
      const row = months[order.indexOf(bm)];
      if (!row) continue;
      if (fyStart === start) row.thisYear = round2(row.thisYear + netOfVat(b));
      else if (fyStart === start - 1) row.lastYear = round2(row.lastYear + netOfVat(b));
    }
    return { fiscalYear: label(start), previousFiscalYear: label(start - 1), months };
  }

  // Sold in the period (by bill date), returned lines taken off.
  private async bestItems(companyId: string, from: string, to: string) {
    const bills = await this.prisma.salesOrder.findMany({
      where: { companyId, deletedAt: null, dateAd: span(from, to) },
      select: { id: true, items: { select: { id: true, inventoryItemId: true, description: true, quantity: true, unit: true, lineTotal: true, inventoryItem: { select: { itemName: true, unit: true } } } } },
    });
    const keyOfLine = new Map<string, string>();
    const by = new Map<string, { name: string; unit: string | null; quantity: number; amount: number }>();
    for (const b of bills) {
      for (const it of b.items) {
        const key = it.inventoryItemId ?? `d:${it.description.trim().toLowerCase()}`;
        keyOfLine.set(it.id, key);
        const row = by.get(key) ?? { name: it.inventoryItem?.itemName || it.description, unit: it.unit ?? it.inventoryItem?.unit ?? null, quantity: 0, amount: 0 };
        row.quantity += n(it.quantity);
        row.amount = round2(row.amount + n(it.lineTotal));
        by.set(key, row);
      }
    }
    if (bills.length) {
      const notes = await this.prisma.creditNote.findMany({
        where: { companyId, salesOrderId: { in: bills.map((b) => b.id) }, status: { notIn: ['CANCELLED', 'CLOSED'] } },
        select: { items: true },
      });
      for (const note of notes) {
        for (const line of (Array.isArray(note.items) ? note.items : []) as { orderItemId?: string; quantity?: unknown; amount?: unknown }[]) {
          const row = line.orderItemId ? by.get(keyOfLine.get(line.orderItemId) ?? '') : undefined;
          if (!row) continue;
          row.quantity -= n(line.quantity);
          row.amount = round2(row.amount - n(line.amount));
        }
      }
    }
    return [...by.values()]
      .map((r) => ({ ...r, quantity: Math.round(r.quantity * 1000) / 1000 }))
      .filter((r) => r.quantity > 0 || r.amount > 0)
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 10);
  }

  // Customers' payments received in the period: how many days after the bill
  // they came, on average (weighted by amount). Paid on the spot = 0 days.
  private async latePayers(companyId: string, from: string, to: string) {
    const payments = await this.prisma.payment.findMany({
      where: { companyId, voidedAt: null, dateAd: span(from, to), salesOrder: { deletedAt: null } },
      select: { amount: true, tdsAmount: true, dateAd: true, salesOrder: { select: { dateAd: true, clientId: true, clientName: true } } },
    });
    const by = new Map<string, { name: string; weighted: number; amount: number; payments: number }>();
    for (const p of payments) {
      const bill = p.salesOrder!;
      const key = bill.clientId ?? bill.clientName.trim().toLowerCase();
      const days = Math.max(0, dayNo(iso(p.dateAd)) - dayNo(iso(bill.dateAd)));
      const amount = n(p.amount) + n(p.tdsAmount);
      const row = by.get(key) ?? { name: bill.clientName, weighted: 0, amount: 0, payments: 0 };
      row.weighted += days * amount;
      row.amount += amount;
      row.payments += 1;
      by.set(key, row);
    }
    return [...by.values()]
      .filter((r) => r.amount > 0)
      .map((r) => ({ name: r.name, avgDays: Math.round(r.weighted / r.amount), payments: r.payments, amount: round2(r.amount) }))
      .filter((r) => r.avgDays > 0)
      .sort((a, b) => b.avgDays - a.avgDays)
      .slice(0, 8);
  }

  // Made in the period. Still ACTIVE past its "valid until" counts as expired;
  // one marked Cancelled (the customer said no) is lost, not open.
  private async quotations(companyId: string, from: string, to: string, today: string) {
    const quotes = await this.prisma.quotation.findMany({
      where: { companyId, dateAd: span(from, to) },
      select: { status: true, remark: true, validUntil: true, totalAmount: true },
    });
    const sum = { open: { count: 0, amount: 0 }, converted: { count: 0, amount: 0 }, expired: { count: 0, amount: 0 }, cancelled: { count: 0, amount: 0 } };
    for (const q of quotes) {
      const k = q.status === 'CONVERTED' ? 'converted'
        : q.remark === 'CANCELLED' ? 'cancelled'
        : q.status === 'EXPIRED' || (q.validUntil && iso(q.validUntil) < today) ? 'expired' : 'open';
      sum[k].count += 1;
      sum[k].amount = round2(sum[k].amount + n(q.totalAmount));
    }
    const decided = sum.converted.count + sum.expired.count + sum.cancelled.count;
    return { ...sum, total: quotes.length, conversionRate: decided ? Math.round((sum.converted.count / decided) * 100) : null };
  }

  // On the shelf, and nothing sold for SLOW_STOCK_DAYS (counted from when the
  // item was added if it has never sold).
  private async slowStock(companyId: string, today: string) {
    const items = await this.prisma.inventoryItem.findMany({
      where: { companyId, deletedAt: null, quantity: { gt: 0 } },
      select: { id: true, itemName: true, description: true, quantity: true, unit: true, unitPurchasePrice: true, createdAt: true },
    });
    if (!items.length) return { items: [], total: 0, count: 0, days: SLOW_STOCK_DAYS };
    // When each item was last on a sales bill.
    const lines = await this.prisma.salesOrderItem.findMany({
      where: { inventoryItemId: { in: items.map((i) => i.id) }, salesOrder: { companyId, deletedAt: null } },
      select: { inventoryItemId: true, salesOrder: { select: { dateAd: true } } },
    });
    const lastSold = new Map<string, Date>();
    for (const l of lines) {
      const prev = lastSold.get(l.inventoryItemId!);
      if (!prev || l.salesOrder.dateAd > prev) lastSold.set(l.inventoryItemId!, l.salesOrder.dateAd);
    }
    const cutoff = dayNo(today) - SLOW_STOCK_DAYS;
    const slow = items
      .map((i) => {
        const last = lastSold.get(i.id) ?? null;
        const since = last ?? i.createdAt;
        return {
          name: i.itemName || i.description || '—', quantity: n(i.quantity), unit: i.unit,
          value: round2(n(i.quantity) * n(i.unitPurchasePrice)),
          lastSold: last ? iso(last) : null,
          idle: dayNo(iso(since)) <= cutoff,
        };
      })
      .filter((i) => i.idle)
      .sort((a, b) => b.value - a.value)
      .map(({ idle: _idle, ...rest }) => rest);
    return { items: slow.slice(0, 10), total: round2(slow.reduce((s, i) => s + i.value, 0)), count: slow.length, days: SLOW_STOCK_DAYS };
  }
}
