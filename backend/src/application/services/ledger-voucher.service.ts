import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { LedgerDetailService } from './ledger-detail.service';
import { adToBs } from '@easy-books/shared';
import { nepalToday } from '../../../core/utils/nepal-time';

const n = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;
const contains = (q: string) => ({ contains: q, mode: 'insensitive' as const });
const KINDS = ['PURCHASE', 'SALES', 'EXPENSE', 'CASH'] as const;
type Kind = (typeof KINDS)[number];
const STATUSES = ['UNPAID', 'PARTIAL', 'PAID', 'OVERDUE'] as const;
const CASH_ACCOUNTS = ['Cash in Hand', 'Bank Account', 'Digital Wallet'];

// The Ledger as bills (vouchers): one row per purchase / sale, the expenses,
// and a cash book — each opening to its own Dr/Cr lines. The account totals
// are the summary at the top.
@Injectable()
export class LedgerVoucherService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly detail: LedgerDetailService,
  ) {}

  async list(companyId: string, opts: { kind?: string; month?: string; q?: string; status?: string; page?: number; pageSize?: number }) {
    const kind = String(opts.kind || '').toUpperCase() as Kind;
    if (!KINDS.includes(kind)) throw new BadRequestException(`Kind must be one of ${KINDS.join(', ')}`);
    const month = opts.month?.trim();
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('Month must be a Nepali month like 2083-08');
    const status = opts.status ? String(opts.status).toUpperCase() : undefined;
    if (status && !(STATUSES as readonly string[]).includes(status)) throw new BadRequestException(`Status must be one of ${STATUSES.join(', ')}`);
    const pageSize = Math.min(Math.max(Number(opts.pageSize) || 50, 1), 200);
    const page = Math.max(Number(opts.page) || 1, 1);
    const q = opts.q?.trim() || undefined;
    const p = { companyId, month, q, status, page, pageSize };

    if (kind === 'PURCHASE') return this.purchases(p);
    if (kind === 'SALES') return this.sales(p);
    return this.entries(kind, p);
  }

  private balances(companyId: string, names: string[]) {
    return this.prisma.ledgerAccount.findMany({ where: { companyId, isSystem: true, accountName: { in: names } }, select: { accountName: true, currentBalance: true } })
      .then((rows) => (name: string) => n(rows.find((r) => r.accountName === name)?.currentBalance));
  }

  // Status from the money: PAID / PARTIAL / UNPAID, and OVERDUE when money is
  // still owed after the due date.
  private statusWhere(status: string | undefined): Record<string, unknown> {
    const today = new Date(new Date().toISOString().slice(0, 10));
    switch (status) {
      case 'PAID': return { status: 'COMPLETED' };
      case 'PARTIAL': return { status: 'PARTIALLY_PAID' };
      case 'UNPAID': return { status: 'PENDING' };
      case 'OVERDUE': return { status: { in: ['PENDING', 'PARTIALLY_PAID'] }, dueDate: { lt: today } };
      default: return {};
    }
  }

  private billRow(o: {
    id: string; dateAd: Date; dateBs: string | null; subtotal: unknown; discountTotal: unknown; laborCharges: unknown; vatAmount: unknown;
    tdsAmount: unknown; tdsWithheld: unknown; totalAmount: unknown; paidAmount: unknown; status: string; dueDate: Date | null; returnedAmount: unknown;
  }, refType: string, extra: Record<string, unknown>) {
    const total = n(o.totalAmount);
    const paid = n(o.paidAmount);
    const returned = n(o.returnedAmount);
    const due = Math.max(0, n(total - returned - paid - (n(o.tdsAmount) - n(o.tdsWithheld))));
    const overdue = !!o.dueDate && due > 0.005 && o.dueDate.toISOString().slice(0, 10) < new Date().toISOString().slice(0, 10);
    const status = o.status === 'CANCELLED' ? 'CANCELLED' : overdue ? 'OVERDUE' : due <= 0.005 ? 'PAID' : paid > 0.005 ? 'PARTIAL' : 'UNPAID';
    return {
      id: o.id, refType, refId: o.id, date: o.dateAd, dateBs: o.dateBs, ...extra,
      amount: n(n(o.subtotal) - n(o.discountTotal) + n(o.laborCharges)), vat: n(o.vatAmount), tds: n(o.tdsAmount),
      total, returned, paid, due, dueDate: o.dueDate, status,
    };
  }

  private async purchases(p: { companyId: string; month?: string; q?: string; status?: string; page: number; pageSize: number }) {
    const where: Prisma.PurchaseOrderWhereInput = {
      companyId: p.companyId, deletedAt: null,
      ...(p.month ? { dateBs: { startsWith: `${p.month}-` } } : {}),
      ...(p.q ? { OR: [{ vendorName: contains(p.q) }, { orderNumber: contains(p.q) }, { vendorBillNumber: contains(p.q) }] } : {}),
      ...(this.statusWhere(p.status) as Prisma.PurchaseOrderWhereInput),
    };
    const [total, orders, bal] = await Promise.all([
      this.prisma.purchaseOrder.count({ where }),
      this.prisma.purchaseOrder.findMany({ where, orderBy: [{ dateAd: 'desc' }, { createdAt: 'desc' }], skip: (p.page - 1) * p.pageSize, take: p.pageSize }),
      this.balances(p.companyId, ['Purchase Expenses', 'VAT Receivable', 'Accounts Payable', 'TDS Payable']),
    ]);
    return {
      kind: 'PURCHASE', total, page: p.page, pageSize: p.pageSize,
      summary: { purchases: bal('Purchase Expenses'), vatToClaim: bal('VAT Receivable'), toPay: bal('Accounts Payable'), tdsToDeposit: bal('TDS Payable') },
      rows: orders.map((o) => this.billRow(o, 'PURCHASE_ORDER', { number: o.orderNumber, vendorBillNumber: o.vendorBillNumber, party: o.vendorName, partyId: o.vendorId })),
    };
  }

  private async sales(p: { companyId: string; month?: string; q?: string; status?: string; page: number; pageSize: number }) {
    const where: Prisma.SalesOrderWhereInput = {
      companyId: p.companyId, deletedAt: null,
      ...(p.month ? { dateBs: { startsWith: `${p.month}-` } } : {}),
      ...(p.q ? { OR: [{ clientName: contains(p.q) }, { invoiceNumber: contains(p.q) }] } : {}),
      ...(this.statusWhere(p.status) as Prisma.SalesOrderWhereInput),
    };
    const [total, orders, bal] = await Promise.all([
      this.prisma.salesOrder.count({ where }),
      this.prisma.salesOrder.findMany({ where, orderBy: [{ dateAd: 'desc' }, { createdAt: 'desc' }], skip: (p.page - 1) * p.pageSize, take: p.pageSize }),
      this.balances(p.companyId, ['Sales Revenue', 'VAT Payable', 'Accounts Receivable']),
    ]);
    return {
      kind: 'SALES', total, page: p.page, pageSize: p.pageSize,
      summary: { sales: bal('Sales Revenue'), vatToPay: bal('VAT Payable'), toCollect: bal('Accounts Receivable') },
      rows: orders.map((o) => this.billRow(o, 'SALES_ORDER', { number: o.invoiceNumber, party: o.clientName, partyId: o.clientId })),
    };
  }

  // Expenses (any expense account except Purchase Expenses, which is the
  // Purchase tab) and the cash book (Cash in Hand / Bank / Wallet): one row per
  // ledger line on those accounts, each opening to its voucher.
  private async entries(kind: 'EXPENSE' | 'CASH', p: { companyId: string; month?: string; q?: string; page: number; pageSize: number }) {
    const accountWhere: Prisma.LedgerAccountWhereInput = kind === 'EXPENSE'
      ? { accountType: 'EXPENSE', accountName: { not: 'Purchase Expenses' } }
      : { isSystem: true, accountName: { in: CASH_ACCOUNTS } };
    const where: Prisma.LedgerEntryWhereInput = {
      companyId: p.companyId,
      account: accountWhere,
      referenceType: { not: 'TRANSACTION_MEMO' },
      ...(p.month ? { dateBs: { startsWith: `${p.month}-` } } : {}),
    };
    if (p.q) where.OR = [{ description: contains(p.q) }, { referenceId: { in: await this.detail.referencesMatching(p.companyId, p.q) } }];

    const [total, rows, sums] = await Promise.all([
      this.prisma.ledgerEntry.count({ where }),
      this.prisma.ledgerEntry.findMany({
        where, include: { account: { select: { accountName: true } } },
        orderBy: [{ dateAd: 'desc' }, { createdAt: 'desc' }], skip: (p.page - 1) * p.pageSize, take: p.pageSize,
      }),
      this.prisma.ledgerAccount.findMany({ where: { companyId: p.companyId, ...accountWhere }, select: { accountName: true, currentBalance: true } }),
    ]);
    const parties = await this.detail.partiesFor(p.companyId, rows);
    const party = (e: { referenceType: string | null; referenceId: string | null }) => parties.get(`${e.referenceType}:${e.referenceId}`) ?? { partyName: null, documentNumber: null };
    const bal = (name: string) => n(sums.find((s) => s.accountName === name)?.currentBalance);

    if (kind === 'EXPENSE') {
      return {
        kind, total, page: p.page, pageSize: p.pageSize,
        summary: { expenses: n(sums.reduce((t, s) => t + n(s.currentBalance), 0)) },
        rows: rows.map((e) => ({
          id: e.id, refType: e.referenceType, refId: e.referenceId, date: e.dateAd, dateBs: e.dateBs,
          account: e.account.accountName, party: party(e).partyName, number: party(e).documentNumber,
          description: e.description, amount: n(n(e.debit) - n(e.credit)),
        })),
      };
    }
    return {
      kind, total, page: p.page, pageSize: p.pageSize,
      summary: { cash: bal('Cash in Hand'), bank: bal('Bank Account'), wallet: bal('Digital Wallet') },
      rows: rows.map((e) => ({
        id: e.id, refType: e.referenceType, refId: e.referenceId, date: e.dateAd, dateBs: e.dateBs,
        account: e.account.accountName, party: party(e).partyName, number: party(e).documentNumber,
        description: e.description, in: n(e.debit), out: n(e.credit), balance: n(e.balance),
      })),
    };
  }

  // One voucher's Dr/Cr lines (debits first); for a purchase / sales bill also
  // each payment with its own lines.
  async voucher(companyId: string, refType?: string, refId?: string) {
    if (!refType || !refId) throw new BadRequestException('refType and refId are required');
    const lines = await this.lines(companyId, refType, refId);
    if (!lines.length) throw new NotFoundException('Voucher not found');
    const [info] = [...(await this.detail.partiesFor(companyId, [{ referenceType: refType, referenceId: refId }])).values()];

    let payments: unknown[] = [];
    let returns: unknown[] = [];
    if (refType === 'PURCHASE_ORDER' || refType === 'SALES_ORDER') {
      // Credit / debit notes on this bill, each with its own Dr/Cr lines.
      const isPurchase = refType === 'PURCHASE_ORDER';
      const notes: { id: string; number: string; dateAd: Date; dateBs: string | null; reason: string; amount: unknown; vatAmount: unknown; refundAmount: unknown; status: string }[] = isPurchase
        ? (await this.prisma.debitNote.findMany({ where: { companyId, purchaseOrderId: refId }, orderBy: { createdAt: 'asc' } })).map((x) => ({ ...x, number: x.debitNoteNumber }))
        : (await this.prisma.creditNote.findMany({ where: { companyId, salesOrderId: refId }, orderBy: { createdAt: 'asc' } })).map((x) => ({ ...x, number: x.creditNoteNumber }));
      returns = await Promise.all(notes.filter((x) => x.status !== 'CANCELLED' && x.status !== 'CLOSED').map(async (x) => ({
        id: x.id, number: x.number, date: x.dateAd, dateBs: x.dateBs, reason: x.reason,
        amount: n(x.amount), vat: n(x.vatAmount), refund: n(x.refundAmount),
        lines: await this.lines(companyId, isPurchase ? 'DEBIT_NOTE' : 'CREDIT_NOTE', x.id),
      })));
      const pays = await this.prisma.payment.findMany({
        where: { companyId, ...(refType === 'PURCHASE_ORDER' ? { purchaseOrderId: refId } : { salesOrderId: refId }) },
        orderBy: [{ dateAd: 'asc' }, { createdAt: 'asc' }],
        include: { cheque: { select: { status: true } } },
      });
      // An undone payment (cheque bounced / cancelled) shows its reversing lines too.
      payments = await Promise.all(pays.map(async (pay) => ({
        id: pay.id, date: pay.dateAd, dateBs: pay.dateBs, method: pay.paymentMethod, reference: pay.referenceNumber,
        amount: n(pay.amount), tds: n(pay.tdsAmount), lines: await this.lines(companyId, 'PAYMENT', pay.id),
        voided: pay.voidedAt
          ? { date: pay.voidedAt, dateBs: adToBs(nepalToday(pay.voidedAt)), reason: pay.cheque?.status === 'CANCELLED' ? 'CANCELLED' : 'BOUNCED', lines: await this.lines(companyId, 'PAYMENT_VOID', pay.id) }
          : null,
      })));
    }
    // A cancelled bill / note (kept, never deleted): its reversing lines, dated the cancel day.
    const cancelLines = /_CANCEL$/.test(refType) ? [] : await this.lines(companyId, `${refType}_CANCEL`, refId);
    const cancelled = cancelLines.length ? { dateBs: cancelLines[0].dateBs, lines: cancelLines } : null;
    // A purchase whose input VAT credit was lost (180-day rule): those lines too.
    const lostLines = refType === 'PURCHASE_ORDER' ? await this.lines(companyId, 'INPUT_VAT_REVERSAL', refId) : [];
    const vatCreditLost = lostLines.length ? { dateBs: lostLines[0].dateBs, lines: lostLines } : null;
    return {
      refType, refId, partyName: info?.partyName ?? null, documentNumber: info?.documentNumber ?? null,
      lines,
      cancelled,
      vatCreditLost,
      totals: { debit: n(lines.reduce((t, l) => t + l.debit, 0)), credit: n(lines.reduce((t, l) => t + l.credit, 0)) },
      payments,
      returns,
    };
  }

  private async lines(companyId: string, referenceType: string, referenceId: string) {
    const rows = await this.prisma.ledgerEntry.findMany({
      where: { companyId, referenceType, referenceId },
      include: { account: { select: { accountName: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows
      .map((e, i) => ({ i, account: e.account.accountName, debit: n(e.debit), credit: n(e.credit), description: e.description, dateBs: e.dateBs }))
      .sort((a, b) => (a.debit > 0 ? 0 : 1) - (b.debit > 0 ? 0 : 1) || a.i - b.i)
      .map(({ i: _i, ...l }) => l);
  }
}
