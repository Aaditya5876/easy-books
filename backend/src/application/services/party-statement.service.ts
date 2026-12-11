import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { adToBs, bsToAd } from '@easy-books/shared';
import { nepalDateKey, nepalToday } from '../../../core/utils/nepal-time';
import { withDue } from '../../../core/utils/bills-due';
import { tdsForBillPayment } from '../../../core/utils/tax-input';
import { netOfReturns } from '@easy-books/shared';

type PartyKind = 'VENDOR' | 'CLIENT';
// TDS = tax kept back from a payment (by us from a vendor, or by a customer
// from us): it clears the bill like a payment, so it gets its own line.
// VOID = a cheque payment that bounced / was cancelled: what it cleared is owed again.
type LineType = 'OPENING' | 'BILL' | 'PAYMENT' | 'TDS' | 'RETURN' | 'REFUND' | 'VOID';

export interface PartyBalance {
  openingBalance: number;
  billed: number;
  paid: number;
  returns: number; // debit notes (vendor) / credit notes (client)
  due: number; // we owe the vendor / the client owes us
  // TDS still to keep back on unpaid bills (goes to IRD, not to the party) and
  // the cash actually left to pay / receive: due − tdsLeft.
  tdsLeft: number;
  cashDue: number;
  // Cash still owed on bills past their due date, and how late the oldest is.
  overdue: number;
  overdueDays: number;
  // Day ("YYYY-MM-DD") of the latest payment made / received, null if none;
  // and the cash paid / received in this Nepali (BS) month.
  lastPaymentDate: string | null;
  paidThisMonth: number;
}

type Activity = { id: string | null; overdue: number; overdueDays: number; lastPaymentDate: string | null; paidThisMonth: number };

// First day of this BS month, as an AD "YYYY-MM-DD".
function bsMonthStart(): string {
  const bs = adToBs(new Date(`${nepalDateKey()}T12:00:00Z`));
  const d = bsToAd(`${bs.slice(0, 7)}-01`);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Per party: overdue bills and payments, from open bills and every payment.
function activityOf(
  openBills: { party: string | null; dueDate: Date | null; totalAmount: unknown; paidAmount: unknown; tdsAmount: unknown; tdsWithheld: unknown; returnedAmount: unknown }[],
  payments: { party: string | null; amount: unknown; dateAd: Date }[],
): Activity[] {
  const by = new Map<string | null, Activity>();
  const get = (id: string | null) => by.get(id) ?? by.set(id, { id, overdue: 0, overdueDays: 0, lastPaymentDate: null, paidThisMonth: 0 }).get(id)!;
  for (const b of withDue(openBills.map((x, i) => ({ ...x, id: String(i) })))) {
    if (b.daysLeft == null || b.daysLeft >= 0) continue;
    const a = get(b.party);
    a.overdue = round(a.overdue + b.due);
    a.overdueDays = Math.max(a.overdueDays, b.daysOverdue);
  }
  const monthStart = bsMonthStart();
  for (const p of payments) {
    const a = get(p.party);
    const d = day(p.dateAd);
    if (!a.lastPaymentDate || d > a.lastPaymentDate) a.lastPaymentDate = d;
    if (d >= monthStart) a.paidThisMonth = round(a.paidThisMonth + n(p.amount));
  }
  return [...by.values()];
}

const DUE_SELECT = { dueDate: true, totalAmount: true, paidAmount: true, tdsAmount: true, tdsWithheld: true, returnedAmount: true } as const;
const OPEN = ['PENDING', 'PARTIALLY_PAID'] as const;

export interface StatementLine {
  date: Date;
  dateBs: string | null;
  type: LineType;
  description: string;
  reference: string | null;
  debit: number;
  credit: number;
  balance: number;
}

const n = (v: unknown) => Number(v ?? 0);
const round = (v: number) => Math.round(v * 100) / 100;
const day = (d: Date) => d.toISOString().slice(0, 10);
const validDay = (v?: string) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export interface StatementPeriod { dateFrom?: string; dateTo?: string }

type PartyRow = { partyId: string; type: LineType; date: Date; dateBs: string | null; createdAt: Date; reference: string | null; description: string; amount: number };
const withParty = <T extends object>(partyId: string, rows: T[]) => rows.map((r) => ({ partyId, ...r }));

// How much each vendor/client is owed or owes, and the running statement
// behind it — read from the bills, payments and notes linked to that party:
//   vendor: opening + purchase bills − payments made − debit notes   (Cr side = we owe)
//   client: opening + sales bills − payments received − credit notes (Dr side = they owe)
// Deleted bills (and their payments) are left out.
@Injectable()
export class PartyStatementService {
  constructor(private readonly prisma: PrismaService) {}

  async vendorBalances(companyId: string): Promise<Map<string, PartyBalance>> {
    const [vendors, bills, notes, openingPaid] = await Promise.all([
      this.prisma.vendor.findMany({ where: { companyId, deletedAt: null }, select: { id: true, openingBalance: true } }),
      this.prisma.purchaseOrder.groupBy({
        by: ['vendorId'], where: { companyId, deletedAt: null, vendorId: { not: null } },
        _sum: { totalAmount: true, paidAmount: true },
      }),
      this.prisma.debitNote.groupBy({ by: ['vendorId'], where: { companyId, vendorId: { not: null }, status: { notIn: ['CANCELLED', 'CLOSED'] } }, _sum: { amount: true } }),
      this.prisma.payment.groupBy({ by: ['vendorId'], where: { companyId, vendorId: { not: null }, purchaseOrderId: null, voidedAt: null }, _sum: { amount: true } }),
    ]);
    const [tds, open, payments] = await Promise.all([
      this.prisma.purchaseOrder.findMany({ where: { companyId, deletedAt: null, vendorId: { not: null }, tdsRate: { gt: 0 }, status: { in: ['PENDING', 'PARTIALLY_PAID'] } }, select: { ...TDS_SELECT, vendorId: true } }),
      this.prisma.purchaseOrder.findMany({ where: { companyId, deletedAt: null, vendorId: { not: null }, status: { in: [...OPEN] }, dueDate: { not: null } }, select: { ...DUE_SELECT, vendorId: true } }),
      this.prisma.payment.findMany({
        where: { companyId, voidedAt: null, OR: [{ vendorId: { not: null } }, { purchaseOrder: { vendorId: { not: null }, deletedAt: null } }] },
        select: { amount: true, dateAd: true, vendorId: true, purchaseOrder: { select: { vendorId: true } } },
      }),
    ]);
    const activity = activityOf(open.map(({ vendorId, ...b }) => ({ party: vendorId, ...b })), payments.map((p) => ({ party: p.vendorId ?? p.purchaseOrder?.vendorId ?? null, amount: p.amount, dateAd: p.dateAd })));
    return this.toBalances(vendors, bills.map((b) => ({ id: b.vendorId, ...b._sum })), notes.map((x) => ({ id: x.vendorId, amount: x._sum.amount })), openingPaid.map((x) => ({ id: x.vendorId, amount: x._sum.amount })), tds.map((b) => ({ id: b.vendorId, tds: tdsLeftOn(b) })), activity);
  }

  async clientBalances(companyId: string): Promise<Map<string, PartyBalance>> {
    const [clients, bills, notes, openingPaid] = await Promise.all([
      this.prisma.client.findMany({ where: { companyId, deletedAt: null }, select: { id: true, openingBalance: true } }),
      this.prisma.salesOrder.groupBy({
        by: ['clientId'], where: { companyId, deletedAt: null, clientId: { not: null } },
        _sum: { totalAmount: true, paidAmount: true },
      }),
      this.prisma.creditNote.groupBy({ by: ['clientId'], where: { companyId, clientId: { not: null }, status: { notIn: ['CANCELLED', 'CLOSED'] } }, _sum: { amount: true } }),
      this.prisma.payment.groupBy({ by: ['clientId'], where: { companyId, clientId: { not: null }, salesOrderId: null, voidedAt: null }, _sum: { amount: true } }),
    ]);
    const [tds, open, payments] = await Promise.all([
      this.prisma.salesOrder.findMany({ where: { companyId, deletedAt: null, clientId: { not: null }, tdsRate: { gt: 0 }, status: { in: ['PENDING', 'PARTIALLY_PAID'] } }, select: { ...TDS_SELECT, clientId: true } }),
      this.prisma.salesOrder.findMany({ where: { companyId, deletedAt: null, clientId: { not: null }, status: { in: [...OPEN] }, dueDate: { not: null } }, select: { ...DUE_SELECT, clientId: true } }),
      this.prisma.payment.findMany({
        where: { companyId, voidedAt: null, OR: [{ clientId: { not: null } }, { salesOrder: { clientId: { not: null }, deletedAt: null } }] },
        select: { amount: true, dateAd: true, clientId: true, salesOrder: { select: { clientId: true } } },
      }),
    ]);
    const activity = activityOf(open.map(({ clientId, ...b }) => ({ party: clientId, ...b })), payments.map((p) => ({ party: p.clientId ?? p.salesOrder?.clientId ?? null, amount: p.amount, dateAd: p.dateAd })));
    return this.toBalances(clients, bills.map((b) => ({ id: b.clientId, ...b._sum })), notes.map((x) => ({ id: x.clientId, amount: x._sum.amount })), openingPaid.map((x) => ({ id: x.clientId, amount: x._sum.amount })), tds.map((b) => ({ id: b.clientId, tds: tdsLeftOn(b) })), activity);
  }

  async vendorStatement(companyId: string, vendorId: string, period: StatementPeriod = {}) {
    const vendor = await this.prisma.vendor.findFirst({ where: { id: vendorId, companyId, deletedAt: null } });
    if (!vendor) throw new NotFoundException('Vendor not found');
    return this.build('VENDOR', vendor, await this.vendorRows(companyId, vendorId), period);
  }

  // A vendor's statement lines (bills, payments, TDS, returns…) — one vendor,
  // or every vendor at once (partyId says whose) for the ledger summary.
  private async vendorRows(companyId: string, vendorId?: string): Promise<PartyRow[]> {
    const who = vendorId ?? { not: null };
    const [bills, payments, notes] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where: { companyId, vendorId: who, deletedAt: null },
        select: { vendorId: true, orderNumber: true, dateAd: true, dateBs: true, totalAmount: true, createdAt: true, _count: { select: { items: true } } },
      }),
      this.prisma.payment.findMany({
        // Bill payments, and payments of the opening balance (no bill; the vendor is on the payment).
        where: { companyId, OR: [{ purchaseOrder: { vendorId: who, deletedAt: null } }, { purchaseOrderId: null, vendorId: who }] },
        select: { amount: true, tdsAmount: true, paymentMethod: true, referenceNumber: true, dateAd: true, dateBs: true, createdAt: true, voidedAt: true, groupId: true, vendorId: true, cheque: { select: { status: true } }, purchaseOrder: { select: { vendorId: true, orderNumber: true, tdsRate: true } } },
      }),
      this.prisma.debitNote.findMany({
        where: { companyId, vendorId: who, status: { notIn: ['CANCELLED', 'CLOSED'] } },
        select: { vendorId: true, debitNoteNumber: true, reason: true, amount: true, refundAmount: true, refundMethod: true, dateAd: true, dateBs: true, createdAt: true },
      }),
    ]);
    return [
      ...bills.map((b) => ({ partyId: b.vendorId!, type: 'BILL' as const, date: b.dateAd, dateBs: b.dateBs, createdAt: b.createdAt, reference: b.orderNumber, description: `Purchase bill (${b._count.items} items)`, amount: n(b.totalAmount) })),
      ...payments.flatMap((p) => withParty((p.purchaseOrder?.vendorId ?? p.vendorId)!, [
        { type: 'PAYMENT' as const, date: p.dateAd, dateBs: p.dateBs, createdAt: p.createdAt, reference: p.purchaseOrder?.orderNumber ?? null, description: `Payment made — ${methodLabel(p.paymentMethod)}${p.referenceNumber ? ` (${p.referenceNumber})` : ''}${p.purchaseOrder ? '' : ' — opening balance'}`, amount: n(p.amount) },
        ...(n(p.tdsAmount) > 0 ? [{ type: 'TDS' as const, date: p.dateAd, dateBs: p.dateBs, createdAt: p.createdAt, reference: p.purchaseOrder?.orderNumber ?? null, description: `TDS kept back (${n(p.purchaseOrder?.tdsRate)}%) — owed to IRD`, amount: n(p.tdsAmount) }] : []),
        ...voidRow(p, p.purchaseOrder?.orderNumber ?? null),
      ])),
      ...notes.flatMap((x) => withParty(x.vendorId!, [
        { type: 'RETURN' as const, date: x.dateAd, dateBs: x.dateBs, createdAt: x.createdAt, reference: x.debitNoteNumber, description: `Debit note — ${x.reason}`, amount: n(x.amount) },
        // Money the vendor gave back: we are owed less, so the balance goes back up.
        ...(n(x.refundAmount) > 0 ? [{ type: 'REFUND' as const, date: x.dateAd, dateBs: x.dateBs, createdAt: x.createdAt, reference: x.debitNoteNumber, description: `Refund received — ${methodLabel(x.refundMethod ?? '')}`, amount: n(x.refundAmount) }] : []),
      ])),
    ];
  }

  async clientStatement(companyId: string, clientId: string, period: StatementPeriod = {}) {
    const client = await this.prisma.client.findFirst({ where: { id: clientId, companyId, deletedAt: null } });
    if (!client) throw new NotFoundException('Client not found');
    return this.build('CLIENT', client, await this.clientRows(companyId, clientId), period);
  }

  private async clientRows(companyId: string, clientId?: string): Promise<PartyRow[]> {
    const who = clientId ?? { not: null };
    const [bills, payments, notes] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where: { companyId, clientId: who, deletedAt: null },
        select: { clientId: true, invoiceNumber: true, dateAd: true, dateBs: true, totalAmount: true, createdAt: true, _count: { select: { items: true } } },
      }),
      this.prisma.payment.findMany({
        where: { companyId, OR: [{ salesOrder: { clientId: who, deletedAt: null } }, { salesOrderId: null, clientId: who }] },
        select: { amount: true, tdsAmount: true, paymentMethod: true, referenceNumber: true, dateAd: true, dateBs: true, createdAt: true, voidedAt: true, groupId: true, clientId: true, cheque: { select: { status: true } }, salesOrder: { select: { clientId: true, invoiceNumber: true, tdsRate: true } } },
      }),
      this.prisma.creditNote.findMany({
        where: { companyId, clientId: who, status: { notIn: ['CANCELLED', 'CLOSED'] } },
        select: { clientId: true, creditNoteNumber: true, reason: true, amount: true, refundAmount: true, refundMethod: true, dateAd: true, dateBs: true, createdAt: true },
      }),
    ]);
    return [
      ...bills.map((b) => ({ partyId: b.clientId!, type: 'BILL' as const, date: b.dateAd, dateBs: b.dateBs, createdAt: b.createdAt, reference: b.invoiceNumber, description: `Sales bill (${b._count.items} items)`, amount: n(b.totalAmount) })),
      ...payments.flatMap((p) => withParty((p.salesOrder?.clientId ?? p.clientId)!, [
        { type: 'PAYMENT' as const, date: p.dateAd, dateBs: p.dateBs, createdAt: p.createdAt, reference: p.salesOrder?.invoiceNumber ?? null, description: `Payment received — ${methodLabel(p.paymentMethod)}${p.referenceNumber ? ` (${p.referenceNumber})` : ''}${p.salesOrder ? '' : ' — opening balance'}`, amount: n(p.amount) },
        ...(n(p.tdsAmount) > 0 ? [{ type: 'TDS' as const, date: p.dateAd, dateBs: p.dateBs, createdAt: p.createdAt, reference: p.salesOrder?.invoiceNumber ?? null, description: `TDS kept back by the customer (${n(p.salesOrder?.tdsRate)}%)`, amount: n(p.tdsAmount) }] : []),
        ...voidRow(p, p.salesOrder?.invoiceNumber ?? null),
      ])),
      ...notes.flatMap((x) => withParty(x.clientId!, [
        { type: 'RETURN' as const, date: x.dateAd, dateBs: x.dateBs, createdAt: x.createdAt, reference: x.creditNoteNumber, description: `Credit note — ${x.reason}`, amount: n(x.amount) },
        // Money given back to the customer: the balance goes back up.
        ...(n(x.refundAmount) > 0 ? [{ type: 'REFUND' as const, date: x.dateAd, dateBs: x.dateBs, createdAt: x.createdAt, reference: x.creditNoteNumber, description: `Refund paid — ${methodLabel(x.refundMethod ?? '')}`, amount: n(x.refundAmount) }] : []),
      ])),
    ];
  }

  // The Ledger Summary for a period: one row per vendor / client —
  //   opening  = what was owed on the first day (its opening balance + all before)
  //   billed   = sales / purchase bills in the period
  //   settled  = received / paid in the period (money, TDS kept back, returns;
  //              less refunds and bounced cheques, which put the debt back)
  //   closing  = opening + billed − settled (= the statement's closing balance)
  // Parties with nothing to show are left out.
  async ledgerSummary(companyId: string, period: StatementPeriod = {}) {
    const from = validDay(period.dateFrom);
    const to = validDay(period.dateTo);
    const [vendors, clients, vendorRows, clientRows] = await Promise.all([
      this.prisma.vendor.findMany({ where: { companyId, deletedAt: null }, select: { id: true, name: true, openingBalance: true, createdAt: true } }),
      this.prisma.client.findMany({ where: { companyId, deletedAt: null }, select: { id: true, name: true, openingBalance: true, createdAt: true } }),
      this.vendorRows(companyId),
      this.clientRows(companyId),
    ]);
    const summarise = (kind: PartyKind, parties: { id: string; name: string; openingBalance: unknown; createdAt: Date }[], rows: PartyRow[]) => {
      const byParty = new Map<string, PartyRow[]>();
      for (const r of rows) byParty.set(r.partyId, [...(byParty.get(r.partyId) ?? []), r]);
      return parties.map((p) => {
        let opening = day(p.createdAt) <= (to ?? '9999') ? n(p.openingBalance) : 0;
        let billed = 0;
        let settled = 0;
        for (const r of byParty.get(p.id) ?? []) {
          const d = day(r.date);
          if (to && d > to) continue;
          const up = r.type === 'BILL' || r.type === 'REFUND' || r.type === 'VOID';
          if (from && d < from) opening += up ? r.amount : -r.amount;
          else if (r.type === 'BILL') billed += r.amount;
          else settled += up ? -r.amount : r.amount;
        }
        opening = round(opening);
        billed = round(billed);
        settled = round(settled);
        return { id: p.id, kind, name: p.name, opening, billed, settled, closing: round(opening + billed - settled) };
      }).filter((r) => r.opening || r.billed || r.settled);
    };
    const rows = [...summarise('CLIENT', clients, clientRows), ...summarise('VENDOR', vendors, vendorRows)]
      .sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind));
    const total = (kind: PartyKind, key: 'opening' | 'billed' | 'settled' | 'closing') => round(rows.filter((r) => r.kind === kind).reduce((s, r) => s + r[key], 0));
    return {
      period: { dateFrom: from, dateTo: to },
      rows,
      totals: {
        clients: { opening: total('CLIENT', 'opening'), sales: total('CLIENT', 'billed'), received: total('CLIENT', 'settled'), receivable: total('CLIENT', 'closing') },
        vendors: { opening: total('VENDOR', 'opening'), purchases: total('VENDOR', 'billed'), paid: total('VENDOR', 'settled'), payable: total('VENDOR', 'closing') },
      },
    };
  }

  private toBalances(
    parties: { id: string; openingBalance: unknown }[],
    bills: { id: string | null; totalAmount: unknown; paidAmount: unknown }[],
    notes: { id: string | null; amount: unknown }[],
    openingPaid: { id: string | null; amount: unknown }[] = [],
    tdsLeft: { id: string | null; tds: number }[] = [],
    activity: Activity[] = [],
  ): Map<string, PartyBalance> {
    const activityBy = new Map(activity.map((a) => [a.id, a]));
    const tdsBy = new Map<string | null, number>();
    for (const x of tdsLeft) tdsBy.set(x.id, (tdsBy.get(x.id) ?? 0) + x.tds);
    const billBy = new Map(bills.map((b) => [b.id, b]));
    const noteBy = new Map(notes.map((x) => [x.id, n(x.amount)]));
    // Paid towards the opening balance (Transactions), not against any bill.
    const openingPaidBy = new Map(openingPaid.map((x) => [x.id, n(x.amount)]));
    return new Map(parties.map((p) => {
      const openingBalance = round(n(p.openingBalance));
      const billed = round(n(billBy.get(p.id)?.totalAmount));
      const paid = round(n(billBy.get(p.id)?.paidAmount) + (openingPaidBy.get(p.id) ?? 0));
      const returns = round(noteBy.get(p.id) ?? 0);
      const due = round(openingBalance + billed - paid - returns);
      const tdsLeft = round(tdsBy.get(p.id) ?? 0);
      const a = activityBy.get(p.id);
      return [p.id, {
        openingBalance, billed, paid, returns, due, tdsLeft, cashDue: round(due - tdsLeft),
        overdue: a?.overdue ?? 0, overdueDays: a?.overdueDays ?? 0, lastPaymentDate: a?.lastPaymentDate ?? null, paidThisMonth: a?.paidThisMonth ?? 0,
      }];
    }));
  }

  // Vendor statement: what we owe goes on the Credit side; client statement:
  // what they owe goes on the Debit side — the same sides the ledger uses for
  // Accounts Payable / Receivable. The opening balance is always the first line.
  // For a period (e.g. one fiscal year): everything before it is one "Balance
  // brought forward" line, and anything after it is left out.
  private build(
    kind: PartyKind,
    party: { id: string; name: string; openingBalance: unknown; createdAt: Date },
    rows: { type: LineType; date: Date; dateBs: string | null; createdAt: Date; reference: string | null; description: string; amount: number }[],
    period: StatementPeriod = {},
  ) {
    const increasesBalance = (type: LineType) => type === 'OPENING' || type === 'BILL' || type === 'REFUND' || type === 'VOID';
    const owedSide: 'debit' | 'credit' = kind === 'VENDOR' ? 'credit' : 'debit';
    const otherSide = owedSide === 'debit' ? 'credit' : 'debit';

    const opening = round(n(party.openingBalance));
    const sorted = [...rows].sort((a, b) => day(a.date).localeCompare(day(b.date)) || a.createdAt.getTime() - b.createdAt.getTime());
    const every = [
      ...(opening > 0 ? [{ type: 'OPENING' as const, date: party.createdAt, dateBs: adToBs(party.createdAt), createdAt: party.createdAt, reference: null, description: 'Opening balance', amount: opening }] : []),
      ...sorted,
    ];
    const from = validDay(period.dateFrom);
    const to = validDay(period.dateTo);
    const before = from ? every.filter((r) => day(r.date) < from) : [];
    const within = every.filter((r) => (!from || day(r.date) >= from) && (!to || day(r.date) <= to));
    const broughtForward = round(before.reduce((sum, r) => sum + (increasesBalance(r.type) ? r.amount : -r.amount), 0));
    const all = [
      // Owed the other way (e.g. paid in advance) is shown as a negative balance.
      ...(before.length && broughtForward !== 0 ? [{
        type: 'OPENING' as const, date: new Date(`${from}T00:00:00Z`), dateBs: adToBs(new Date(`${from}T00:00:00Z`)), createdAt: new Date(0),
        reference: null, description: 'Balance brought forward', amount: broughtForward,
      }] : []),
      ...within,
    ];

    let balance = 0;
    let totalDebit = 0;
    let totalCredit = 0;
    const lines: StatementLine[] = all.map((r) => {
      // A negative amount (only a brought-forward advance) goes on the other side.
      const side = increasesBalance(r.type) === r.amount >= 0 ? owedSide : otherSide;
      const debit = side === 'debit' ? round(Math.abs(r.amount)) : 0;
      const credit = side === 'credit' ? round(Math.abs(r.amount)) : 0;
      balance = round(balance + (increasesBalance(r.type) ? r.amount : -r.amount));
      totalDebit += debit;
      totalCredit += credit;
      return { date: r.date, dateBs: r.dateBs, type: r.type, description: r.description, reference: r.reference, debit, credit, balance };
    });

    return {
      party: { id: party.id, name: party.name, kind },
      period: { dateFrom: from, dateTo: to },
      lines,
      totals: { debit: round(totalDebit), credit: round(totalCredit) },
      closingBalance: balance,
    };
  }
}

// The cheque behind a payment bounced / was cancelled: one line on that day
// puts back everything the payment cleared (money + TDS kept back).
function voidRow(
  p: { voidedAt: Date | null; amount: unknown; tdsAmount: unknown; referenceNumber: string | null; cheque: { status: string } | null },
  reference: string | null,
) {
  if (!p.voidedAt) return [];
  const what = p.cheque?.status === 'CANCELLED' ? 'cancelled' : 'bounced';
  return [{
    type: 'VOID' as const, date: nepalToday(p.voidedAt), dateBs: adToBs(nepalToday(p.voidedAt)), createdAt: p.voidedAt, reference,
    description: `Cheque${p.referenceNumber ? ` #${p.referenceNumber}` : ''} ${what} — payment undone`,
    amount: round(n(p.amount) + n(p.tdsAmount)),
  }];
}

const TDS_SELECT = { totalAmount: true, vatAmount: true, tdsRate: true, paidAmount: true, tdsWithheld: true, returnedAmount: true, returnedVat: true } as const;

// TDS still to keep back on an unpaid bill: what is left of it minus the cash due.
function tdsLeftOn(b: { totalAmount: unknown; vatAmount: unknown; tdsRate: unknown; paidAmount: unknown; tdsWithheld: unknown; returnedAmount: unknown; returnedVat: unknown }) {
  const left = netOfReturns(b).totalAmount - n(b.paidAmount);
  return Math.max(0, round(left - tdsForBillPayment(b, 0).netDue));
}

function methodLabel(method: string) {
  return ({ CASH: 'Cash', BANK_TRANSFER: 'Bank', CHEQUE: 'Cheque', QR: 'QR / Wallet', CREDIT: 'Credit' } as Record<string, string>)[method] ?? method;
}
