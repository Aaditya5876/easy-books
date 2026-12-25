import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { PartyStatementService } from './party-statement.service';

const n = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;
const contains = (q: string) => ({ contains: q, mode: 'insensitive' as const });

type Party = { partyName: string | null; documentNumber: string | null };

// Ledger detail for one account: who is behind Accounts Payable / Receivable,
// and the account's own entries with the party each line was with.
@Injectable()
export class LedgerDetailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly statements: PartyStatementService,
  ) {}

  private async account(companyId: string, id: string) {
    const account = await this.prisma.ledgerAccount.findFirst({ where: { id, companyId } });
    if (!account) throw new NotFoundException('Ledger account not found');
    return account;
  }

  // Accounts Payable → by vendor, Accounts Receivable → by client (the same
  // balances as Vendors / Clients). What isn't tied to anyone — e.g. a pending
  // expense typed in Transactions — is `notLinked`, so the rows always add up
  // to the account. Parties with nothing owed are left out unless searched for.
  async parties(companyId: string, accountId: string, q?: string) {
    const account = await this.account(companyId, accountId);
    const kind = account.isSystem && account.accountName === 'Accounts Payable' ? 'vendor'
      : account.isSystem && account.accountName === 'Accounts Receivable' ? 'client' : null;
    if (!kind) throw new BadRequestException('Only Accounts Payable and Accounts Receivable have a breakdown by party');

    const [records, balances] = await Promise.all([
      kind === 'vendor'
        ? this.prisma.vendor.findMany({ where: { companyId, deletedAt: null }, select: { id: true, name: true, phone: true } })
        : this.prisma.client.findMany({ where: { companyId, deletedAt: null }, select: { id: true, name: true, phone: true } }),
      kind === 'vendor' ? this.statements.vendorBalances(companyId) : this.statements.clientBalances(companyId),
    ]);
    const all = records.map((r) => ({ id: r.id, name: r.name, phone: r.phone ?? null, balance: n(balances.get(r.id)?.due) }));
    const total = n(account.currentBalance);
    const notLinked = n(total - all.reduce((s, p) => s + p.balance, 0));
    const search = q?.trim().toLowerCase();
    const parties = all
      .filter((p) => (search ? p.name.toLowerCase().includes(search) : Math.abs(p.balance) > 0.005))
      .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
    return { kind, total, notLinked, parties };
  }

  // The account's own entries, newest first, paged, each with the party it
  // was with and the bill / invoice number. `q` searches the description and
  // the party name.
  async entries(companyId: string, accountId: string, opts: { q?: string; page?: number; pageSize?: number } = {}) {
    await this.account(companyId, accountId);
    const pageSize = Math.min(Math.max(Number(opts.pageSize) || 100, 1), 500);
    const page = Math.max(Number(opts.page) || 1, 1);
    const q = opts.q?.trim();

    const where: Prisma.LedgerEntryWhereInput = { companyId, accountId };
    if (q) where.OR = [{ description: contains(q) }, { referenceId: { in: await this.referencesMatching(companyId, q) } }];

    const [total, rows] = await Promise.all([
      this.prisma.ledgerEntry.count({ where }),
      this.prisma.ledgerEntry.findMany({ where, orderBy: [{ dateAd: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    const parties = await this.partiesFor(companyId, rows);
    return {
      total, page, pageSize,
      entries: rows.map((e) => ({ ...e, ...(parties.get(`${e.referenceType}:${e.referenceId}`) ?? { partyName: null, documentNumber: null }) })),
    };
  }

  // Who each entry was with, looked up in batches by what posted it.
  async partiesFor(companyId: string, rows: { referenceType: string | null; referenceId: string | null }[]) {
    const ids = (type: string) => [...new Set(rows.filter((r) => r.referenceType === type && r.referenceId).map((r) => r.referenceId!))];
    const out = new Map<string, Party>();
    const put = (type: string, id: string, partyName: string | null, documentNumber: string | null = null) => out.set(`${type}:${id}`, { partyName, documentNumber });

    const [pos, sos, pays, openingV, openingC, txns, cns, dns, payrolls] = await Promise.all([
      this.prisma.purchaseOrder.findMany({ where: { companyId, id: { in: [...ids('PURCHASE_ORDER'), ...ids('PURCHASE_ORDER_CANCEL'), ...ids('INPUT_VAT_REVERSAL'), ...ids('INPUT_VAT_REVERSAL_CANCEL')] } }, select: { id: true, vendorName: true, orderNumber: true } }),
      this.prisma.salesOrder.findMany({ where: { companyId, id: { in: [...ids('SALES_ORDER'), ...ids('SALES_ORDER_CANCEL')] } }, select: { id: true, clientName: true, invoiceNumber: true } }),
      this.prisma.payment.findMany({
        where: { companyId, id: { in: [...ids('PAYMENT'), ...ids('PAYMENT_VOID')] } },
        select: { id: true, purchaseOrder: { select: { vendorName: true, orderNumber: true } }, salesOrder: { select: { clientName: true, invoiceNumber: true } } },
      }),
      this.prisma.vendor.findMany({ where: { companyId, id: { in: ids('OPENING_BALANCE') } }, select: { id: true, name: true } }),
      this.prisma.client.findMany({ where: { companyId, id: { in: ids('OPENING_BALANCE') } }, select: { id: true, name: true } }),
      this.prisma.transaction.findMany({ where: { companyId, id: { in: [...ids('TRANSACTION'), ...ids('TRANSACTION_PENDING'), ...ids('TRANSACTION_PAYMENT'), ...ids('TRANSACTION_MEMO')] } }, select: { id: true, partyName: true, reference: true } }),
      this.prisma.creditNote.findMany({ where: { companyId, id: { in: [...ids('CREDIT_NOTE'), ...ids('CREDIT_NOTE_CANCEL')] } }, select: { id: true, creditNoteNumber: true, client: { select: { name: true } } } }),
      this.prisma.debitNote.findMany({ where: { companyId, id: { in: [...ids('DEBIT_NOTE'), ...ids('DEBIT_NOTE_CANCEL')] } }, select: { id: true, debitNoteNumber: true, vendor: { select: { name: true } } } }),
      this.prisma.payroll.findMany({ where: { companyId, id: { in: [...ids('PAYROLL'), ...ids('PAYROLL_ACCRUAL')] } }, select: { id: true, month: true, employee: { select: { name: true } } } }),
    ]);
    // *_CANCEL = the same document cancelled (its reversing entries);
    // INPUT_VAT_REVERSAL = the bill's VAT credit lost under the 180-day rule.
    for (const p of pos) for (const type of ['PURCHASE_ORDER', 'PURCHASE_ORDER_CANCEL', 'INPUT_VAT_REVERSAL', 'INPUT_VAT_REVERSAL_CANCEL']) put(type, p.id, p.vendorName, p.orderNumber);
    for (const s of sos) for (const type of ['SALES_ORDER', 'SALES_ORDER_CANCEL']) put(type, s.id, s.clientName, s.invoiceNumber);
    for (const p of pays) {
      // PAYMENT_VOID = the same payment undone (its cheque bounced / was cancelled).
      for (const type of ['PAYMENT', 'PAYMENT_VOID']) put(type, p.id, p.purchaseOrder?.vendorName ?? p.salesOrder?.clientName ?? null, p.purchaseOrder?.orderNumber ?? p.salesOrder?.invoiceNumber ?? null);
    }
    for (const v of [...openingV, ...openingC]) put('OPENING_BALANCE', v.id, v.name, null);
    for (const t of txns) for (const type of ['TRANSACTION', 'TRANSACTION_PENDING', 'TRANSACTION_PAYMENT', 'TRANSACTION_MEMO']) put(type, t.id, t.partyName ?? null, t.reference ?? null);
    for (const c of cns) for (const type of ['CREDIT_NOTE', 'CREDIT_NOTE_CANCEL']) put(type, c.id, c.client?.name ?? null, c.creditNoteNumber);
    for (const d of dns) for (const type of ['DEBIT_NOTE', 'DEBIT_NOTE_CANCEL']) put(type, d.id, d.vendor?.name ?? null, d.debitNoteNumber);
    for (const p of payrolls) for (const type of ['PAYROLL', 'PAYROLL_ACCRUAL']) put(type, p.id, p.employee.name, p.month);
    for (const id of ids('TAX_DEPOSIT')) put('TAX_DEPOSIT', id, 'Inland Revenue Department');
    return out;
  }

  // Ids of whatever posted entries for a party whose name matches `q`.
  async referencesMatching(companyId: string, q: string): Promise<string[]> {
    const name = contains(q);
    const [pos, sos, pays, vendors, clients, txns, payrolls] = await Promise.all([
      this.prisma.purchaseOrder.findMany({ where: { companyId, vendorName: name }, select: { id: true } }),
      this.prisma.salesOrder.findMany({ where: { companyId, clientName: name }, select: { id: true } }),
      this.prisma.payment.findMany({ where: { companyId, OR: [{ purchaseOrder: { vendorName: name } }, { salesOrder: { clientName: name } }] }, select: { id: true } }),
      this.prisma.vendor.findMany({ where: { companyId, name }, select: { id: true } }),
      this.prisma.client.findMany({ where: { companyId, name }, select: { id: true } }),
      this.prisma.transaction.findMany({ where: { companyId, partyName: name }, select: { id: true } }),
      this.prisma.payroll.findMany({ where: { companyId, employee: { name } }, select: { id: true } }),
    ]);
    return [...pos, ...sos, ...pays, ...vendors, ...clients, ...txns, ...payrolls].map((r) => r.id);
  }
}
