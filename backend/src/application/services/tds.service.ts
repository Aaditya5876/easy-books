import { BadRequestException, Injectable } from '@nestjs/common';
import { tdsDepositDueBs, adToBs } from '@easy-books/shared';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { parseAmount, parseDate, parseMethod, round2 } from '../../../core/utils/bill-payment';
import { LedgerPostingService } from './ledger-posting.service';

const n = (v: unknown) => Number(v ?? 0);
const DEPOSIT_KINDS = ['TDS', 'SALARY_TAX'] as const;

// TDS for the e-TDS return: what was kept back from suppliers and salaries in
// a Nepali month (deposit and file by the 25th of the next month), what
// customers kept back from us, and deposits made to IRD.
@Injectable()
export class TdsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
  ) {}

  async report(companyId: string, month: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '')) throw new BadRequestException('Month must be a Nepali month like 2083-08');
    const inMonth = { startsWith: `${month}-` };

    const [made, received, payrolls, deposits, tdsPayable, salaryTaxPayable] = await Promise.all([
      this.prisma.payment.findMany({
        where: { companyId, dateBs: inMonth, tdsAmount: { gt: 0 }, voidedAt: null, purchaseOrder: { deletedAt: null } },
        include: { purchaseOrder: { select: { orderNumber: true, vendorName: true, vendorPanVat: true, tdsRate: true, vendor: { select: { panVat: true } } } } },
        orderBy: [{ dateAd: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.payment.findMany({
        where: { companyId, dateBs: inMonth, tdsAmount: { gt: 0 }, voidedAt: null, salesOrder: { deletedAt: null } },
        include: { salesOrder: { select: { invoiceNumber: true, clientName: true, clientPanVat: true, tdsRate: true, client: { select: { panVat: true } } } } },
        orderBy: [{ dateAd: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.payroll.findMany({
        where: { companyId, month, pit: { gt: 0 } },
        include: { employee: { select: { name: true, panNumber: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.taxDeposit.findMany({ where: { companyId, dateBs: inMonth }, orderBy: { dateAd: 'asc' } }),
      this.ledgerPosting.taxAccountBalance(companyId, 'TDS_PAYABLE'),
      this.ledgerPosting.taxAccountBalance(companyId, 'TAX_PAYABLE'),
    ]);

    // Taxable amount = the part of the bill (before VAT) this payment covered.
    const row = (p: (typeof made)[number] | (typeof received)[number], bill: { number: string; name: string; pan: string | null; rate: number }) => ({
      date: p.dateBs,
      billNumber: bill.number,
      partyName: bill.name,
      panVat: bill.pan,
      rate: bill.rate,
      taxableAmount: bill.rate > 0 ? round2((n(p.tdsAmount) * 100) / bill.rate) : 0,
      cashPaid: n(p.amount),
      tds: n(p.tdsAmount),
    });

    const withheld = made.map((p) => row(p, {
      number: p.purchaseOrder!.orderNumber, name: p.purchaseOrder!.vendorName,
      pan: p.purchaseOrder!.vendorPanVat || p.purchaseOrder!.vendor?.panVat || null, rate: n(p.purchaseOrder!.tdsRate),
    }));
    const withheldFromUs = received.map((p) => row(p, {
      number: p.salesOrder!.invoiceNumber, name: p.salesOrder!.clientName,
      pan: p.salesOrder!.clientPanVat || p.salesOrder!.client?.panVat || null, rate: n(p.salesOrder!.tdsRate),
    }));
    const salary = payrolls.map((p) => ({ name: p.employee.name, pan: p.employee.panNumber ?? null, gross: n(p.grossSalary), tax: n(p.pit) }));
    const sum = (rows: { tds?: number; tax?: number }[], key: 'tds' | 'tax') => round2(rows.reduce((t, r) => t + (r[key] ?? 0), 0));

    return {
      month,
      dueDateBs: tdsDepositDueBs(month),
      withheld,
      salary,
      withheldFromUs,
      totals: { tds: sum(withheld, 'tds'), salaryTax: sum(salary, 'tax'), withheldFromUs: sum(withheldFromUs, 'tds') },
      // What is owed to IRD right now (all months), from the ledger.
      payable: { tds: tdsPayable, salaryTax: salaryTaxPayable },
      deposits: deposits.map((d) => ({ id: d.id, kind: d.kind, amount: n(d.amount), paymentMethod: d.paymentMethod, reference: d.reference, dateBs: d.dateBs })),
    };
  }

  // Money paid to IRD: TDS kept back from suppliers, or salary tax.
  async deposit(companyId: string, userId: string, body: Record<string, unknown>) {
    const kind = body?.kind;
    if (typeof kind !== 'string' || !(DEPOSIT_KINDS as readonly string[]).includes(kind)) {
      throw new BadRequestException('Kind must be TDS or SALARY_TAX');
    }
    const amount = parseAmount(body.amount);
    const paymentMethod = parseMethod(body.paymentMethod);
    const dateAd = parseDate(body.dateAd, 'Deposit date');
    const reference = typeof body.reference === 'string' && body.reference.trim() ? body.reference.trim() : null;

    return this.prisma.$transaction(async (tx) => {
      const owed = await this.ledgerPosting.taxAccountBalance(companyId, kind === 'TDS' ? 'TDS_PAYABLE' : 'TAX_PAYABLE', tx);
      if (amount > owed + 0.005) {
        throw new BadRequestException(`That is more than the ${kind === 'TDS' ? 'TDS' : 'salary tax'} owed (${owed})`);
      }
      // Paid from a bank: which one (the only one when not given).
      const bankAccountId = paymentMethod === 'CASH'
        ? null
        : await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, typeof body.bankAccountId === 'string' ? body.bankAccountId : null, paymentMethod);
      const deposit = await tx.taxDeposit.create({
        data: { companyId, kind, amount, paymentMethod, reference, dateAd, dateBs: adToBs(dateAd), createdById: userId, bankAccountId },
      });
      await this.ledgerPosting.postTaxDepositTx(tx, companyId, deposit);
      return { ...deposit, amount: n(deposit.amount) };
    });
  }
}
