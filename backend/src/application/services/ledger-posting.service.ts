import { Injectable, BadRequestException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { adToBs, bsFiscalYearOfAd, bsToAd } from '@easy-books/shared';
import { CHARGE_LABELS } from '../../../core/utils/trade';
import { nepalDay } from '../../../core/utils/bills-due';

type Tx = Prisma.TransactionClient;

export const SYSTEM_ACCOUNTS = {
  SALES_REVENUE: 'Sales Revenue',
  SALES_RETURNS: 'Sales Returns',
  ACCOUNTS_RECEIVABLE: 'Accounts Receivable',
  PURCHASE_EXPENSE: 'Purchase Expenses',
  PURCHASE_RETURNS: 'Purchase Returns',
  ACCOUNTS_PAYABLE: 'Accounts Payable',
  VAT_PAYABLE: 'VAT Payable',
  VAT_RECEIVABLE: 'VAT Receivable',
  // Input VAT that can no longer be claimed (180-day rule, VAT Act s.17(9)): a cost.
  VAT_CREDIT_LOST: 'VAT Credit Lost',
  SALARY_EXPENSE: 'Salary Expense',
  SSF_EXPENSE: 'SSF Expense',
  SSF_PAYABLE: 'SSF Payable',
  TAX_PAYABLE: 'Tax Payable',
  // TDS kept back from suppliers, owed to IRD until deposited.
  TDS_PAYABLE: 'TDS Payable',
  // TDS customers kept back from us: tax already paid on our behalf.
  TDS_RECEIVABLE: 'TDS Receivable',
  SALARY_PAYABLE: 'Salary Payable',
  PAYROLL_DEDUCTIONS: 'Other Payroll Deductions',
  CASH_IN_HAND: 'Cash in Hand',
  BANK: 'Bank Account',
  // A customer's cheque not cleared yet (asset) / our cheque a vendor has not cashed yet (liability).
  CHEQUES_IN_HAND: 'Cheques in Hand',
  CHEQUES_ISSUED: 'Cheques Issued (not cleared)',
  // Bank guarantees: margin money the bank holds, its fees, and claims.
  BG_MARGIN: 'BG Margin (held by bank)',
  BANK_CHARGES: 'Bank Charges',
  BG_CLAIMS_LOSS: 'Guarantee Claims (loss)',
  BG_CLAIMS_INCOME: 'Guarantee Claims Received',
  FEE_RECEIVABLE: 'Fee Receivable',
  OPENING_BALANCE_EQUITY: 'Opening Balance Equity',
  FIXED_ASSETS: 'Fixed Assets',
  // Goods already on the shelf when an item is added (qty × purchase price).
  OPENING_STOCK: 'Opening Stock',
  // A foreign bill at a floating rate paid at a different rate than billed.
  FOREX_GAIN: 'Foreign Exchange Gain',
  FOREX_LOSS: 'Foreign Exchange Loss',
  // Freight, insurance, fees… we pay on an export sale.
  EXPORT_EXPENSES: 'Export Expenses',
};

// Ledger name of a company bank account: "Nabil Bank (0012345)".
export const bankLedgerName = (b: { bankName: string; accountNumber: string }) => `${b.bankName} (${b.accountNumber})`;

@Injectable()
export class LedgerPostingService {
  constructor(private readonly prisma: PrismaService) {}

  // ─── Sales Order ─────────────────────────────────────────────────────────────

  // Pass `tx` to post inside the caller's transaction (all-or-nothing with the
  // document/payment itself); without it the posting is its own transaction.
  async postSalesOrder(companyId: string, salesOrderId: string, tx?: Tx): Promise<void> {
    const db = tx ?? this.prisma;
    const order = await db.salesOrder.findFirst({
      where: { id: salesOrderId, companyId },
    });
    if (!order) return;

    const date = new Date(order.dateAd);
    await this.assertOpenTx(db, companyId, [date]);
    const dateBs = adToBs(date);

    // Net taxable base = subtotal − discounts + labor charges
    const netTaxable = Number(order.subtotal) - Number(order.discountTotal) + Number(order.laborCharges);

    const [salesAccount, arAccount] = await Promise.all([
      this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.SALES_REVENUE, 'INCOME', tx),
      this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE, 'ASSET', tx),
    ]);

    const entries: any[] = [
      // DR Accounts Receivable — customer owes total incl. VAT
      {
        companyId,
        accountId: arAccount.id,
        dateAd: date,
        dateBs,
        description: `Sales Invoice #${order.invoiceNumber} — ${order.clientName}`,
        debit: Number(order.totalAmount),
        credit: 0,
        balance: Number(arAccount.currentBalance) + Number(order.totalAmount),
        referenceType: 'SALES_ORDER',
        referenceId: salesOrderId,
        isAutoPosted: true,
      },
      // CR Sales Revenue — net taxable amount only (excl. VAT, net of discounts)
      {
        companyId,
        accountId: salesAccount.id,
        dateAd: date,
        dateBs,
        description: `Sales Invoice #${order.invoiceNumber} — ${order.clientName}`,
        debit: 0,
        credit: netTaxable,
        balance: Number(salesAccount.currentBalance) + netTaxable,
        referenceType: 'SALES_ORDER',
        referenceId: salesOrderId,
        isAutoPosted: true,
      },
    ];

    let vatAccount: any = null;
    const vatEntries: any[] = [];
    if (order.isVat && Number(order.vatAmount) > 0) {
      vatAccount = await this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.VAT_PAYABLE, 'LIABILITY', tx);
      vatEntries.push({
        companyId,
        accountId: vatAccount.id,
        dateAd: date,
        dateBs,
        description: `VAT on Invoice #${order.invoiceNumber}`,
        debit: 0,
        credit: Number(order.vatAmount),
        balance: Number(vatAccount.currentBalance) + Number(order.vatAmount),
        referenceType: 'SALES_ORDER',
        referenceId: salesOrderId,
        isAutoPosted: true,
      });
    }

    await this.runAll(tx, (d) => [
      ...entries.map((e) => d.ledgerEntry.create({ data: e })),
      ...vatEntries.map((e) => d.ledgerEntry.create({ data: e })),
      d.ledgerAccount.update({
        where: { id: arAccount.id },
        data: { currentBalance: { increment: Number(order.totalAmount) } },
      }),
      d.ledgerAccount.update({
        where: { id: salesAccount.id },
        data: { currentBalance: { increment: netTaxable } },
      }),
      ...(vatAccount
        ? [
            d.ledgerAccount.update({
              where: { id: vatAccount.id },
              data: { currentBalance: { increment: Number(order.vatAmount) } },
            }),
          ]
        : []),
    ]);

    // Export: freight, insurance, fees… we paid (DR Export Expenses / CR Cash|Bank).
    await this.postTradeChargesTx(tx, companyId, {
      date, salesOrderId, account: { account: SYSTEM_ACCOUNTS.EXPORT_EXPENSES, type: 'EXPENSE' },
      description: `Export costs — Invoice #${order.invoiceNumber}`, of: `Invoice #${order.invoiceNumber}`,
    });
  }

  // Costs of an import / export bill paid to others, each from cash or the
  // bank it left: DR the given account / CR Cash|Bank. Same reference as the
  // bill, so deleting the bill takes them back out with it.
  private async postTradeChargesTx(
    tx: Tx | undefined, companyId: string,
    p: { date: Date; purchaseOrderId?: string; salesOrderId?: string; account: { account: string; type: string }; description: string; of: string },
  ) {
    const db = tx ?? this.prisma;
    const charges = await db.tradeCharge.findMany({
      where: { companyId, ...(p.purchaseOrderId ? { purchaseOrderId: p.purchaseOrderId } : { salesOrderId: p.salesOrderId }) },
      orderBy: { createdAt: 'asc' },
    });
    if (!charges.length) return;
    const lines: { account: string; type: string; accountId?: string; debit?: number; credit?: number; description?: string }[] = [];
    for (const c of charges) {
      const what = `${c.label || CHARGE_LABELS[c.kind] || c.kind} — ${p.of}`;
      const paidFrom = c.paymentMethod === 'CASH' ? { account: SYSTEM_ACCOUNTS.CASH_IN_HAND, type: 'ASSET' } : await this.bankLineTx(tx, companyId, c.bankAccountId);
      lines.push({ ...p.account, debit: Number(c.amount), description: what }, { ...paidFrom, credit: Number(c.amount), description: what });
    }
    await this.postLines(tx, companyId, {
      date: p.date, description: p.description,
      referenceType: p.purchaseOrderId ? 'PURCHASE_ORDER' : 'SALES_ORDER', referenceId: (p.purchaseOrderId ?? p.salesOrderId)!,
      lines,
    });
  }

  // ─── Purchase Order ──────────────────────────────────────────────────────────

  // Pass `tx` to post inside the caller's transaction (all-or-nothing with the
  // document/payment itself); without it the posting is its own transaction.
  async postPurchaseOrder(companyId: string, purchaseOrderId: string, tx?: Tx): Promise<void> {
    const db = tx ?? this.prisma;
    const order = await db.purchaseOrder.findFirst({
      where: { id: purchaseOrderId, companyId },
    });
    if (!order) return;

    const date = new Date(order.dateAd);
    await this.assertOpenTx(db, companyId, [date]);
    const dateBs = adToBs(date);

    // Net taxable base = subtotal − discounts + labor charges
    const netTaxable = Number(order.subtotal) - Number(order.discountTotal) + Number(order.laborCharges);

    // A fixed asset bill: the cost is an asset (spread later by depreciation), not an expense.
    const [purchaseAccount, apAccount] = await Promise.all([
      order.isFixedAsset
        ? this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.FIXED_ASSETS, 'ASSET', tx)
        : this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.PURCHASE_EXPENSE, 'EXPENSE', tx),
      this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.ACCOUNTS_PAYABLE, 'LIABILITY', tx),
    ]);

    const entries: any[] = [
      // DR Purchase Expense — net taxable amount
      {
        companyId,
        accountId: purchaseAccount.id,
        dateAd: date,
        dateBs,
        description: order.isFixedAsset ? `Fixed asset — Purchase #${order.orderNumber} — ${order.vendorName}` : `Purchase #${order.orderNumber} — ${order.vendorName}`,
        debit: netTaxable,
        credit: 0,
        balance: Number(purchaseAccount.currentBalance) + netTaxable,
        referenceType: 'PURCHASE_ORDER',
        referenceId: purchaseOrderId,
        isAutoPosted: true,
      },
      // CR Accounts Payable — total incl. VAT
      {
        companyId,
        accountId: apAccount.id,
        dateAd: date,
        dateBs,
        description: `Purchase #${order.orderNumber} — ${order.vendorName}`,
        debit: 0,
        credit: Number(order.totalAmount),
        balance: Number(apAccount.currentBalance) + Number(order.totalAmount),
        referenceType: 'PURCHASE_ORDER',
        referenceId: purchaseOrderId,
        isAutoPosted: true,
      },
    ];

    let vatRcvbl: any = null;
    const vatEntries: any[] = [];
    if (order.isVat && Number(order.vatAmount) > 0) {
      vatRcvbl = await this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.VAT_RECEIVABLE, 'ASSET', tx);
      vatEntries.push({
        companyId,
        accountId: vatRcvbl.id,
        dateAd: date,
        dateBs,
        description: `VAT on Purchase #${order.orderNumber}`,
        debit: Number(order.vatAmount),
        credit: 0,
        balance: Number(vatRcvbl.currentBalance) + Number(order.vatAmount),
        referenceType: 'PURCHASE_ORDER',
        referenceId: purchaseOrderId,
        isAutoPosted: true,
      });
    }

    await this.runAll(tx, (d) => [
      ...entries.map((e) => d.ledgerEntry.create({ data: e })),
      ...vatEntries.map((e) => d.ledgerEntry.create({ data: e })),
      d.ledgerAccount.update({
        where: { id: purchaseAccount.id },
        data: { currentBalance: { increment: netTaxable } },
      }),
      d.ledgerAccount.update({
        where: { id: apAccount.id },
        data: { currentBalance: { increment: Number(order.totalAmount) } },
      }),
      ...(vatRcvbl
        ? [
            d.ledgerAccount.update({
              where: { id: vatRcvbl.id },
              data: { currentBalance: { increment: Number(order.vatAmount) } },
            }),
          ]
        : []),
    ]);

    // Import: duty is part of what the goods cost (DR Purchases); VAT paid at
    // customs is claimable (DR VAT Receivable); both paid to customs (CR Cash/Bank).
    const duty = Number(order.customsDuty);
    const customsVat = Number(order.customsVat);
    if (duty > 0 || customsVat > 0) {
      const ref = order.customsDeclarationNumber ? ` (${order.customsDeclarationNumber})` : '';
      // Cash, or the bank it was paid from (older bills: the shared "Bank Account").
      const paidFrom = order.customsPaymentMethod === 'CASH'
        ? { account: SYSTEM_ACCOUNTS.CASH_IN_HAND, type: 'ASSET' }
        : await this.bankLineTx(tx, companyId, order.customsBankAccountId);
      await this.postLines(tx, companyId, {
        date, description: `Customs on Purchase #${order.orderNumber}${ref}`, referenceType: 'PURCHASE_ORDER', referenceId: purchaseOrderId,
        lines: [
          { account: SYSTEM_ACCOUNTS.PURCHASE_EXPENSE, type: 'EXPENSE', debit: duty, description: `Customs duty — Purchase #${order.orderNumber}${ref}` },
          { account: SYSTEM_ACCOUNTS.VAT_RECEIVABLE, type: 'ASSET', debit: customsVat, description: `VAT paid at customs — Purchase #${order.orderNumber}${ref}` },
          { ...paidFrom, credit: duty + customsVat },
        ],
      });
    }

    // Import: freight, insurance, clearing / legal fees… are part of what the
    // goods cost (DR Purchases), paid to others (CR Cash|Bank).
    await this.postTradeChargesTx(tx, companyId, {
      date, purchaseOrderId, account: { account: SYSTEM_ACCOUNTS.PURCHASE_EXPENSE, type: 'EXPENSE' },
      description: `Import costs — Purchase #${order.orderNumber}`, of: `Purchase #${order.orderNumber}`,
    });
  }

  // ─── Payment Received (Sales) ─────────────────────────────────────────────────

  // Pass `tx` to post inside the caller's transaction (all-or-nothing with the
  // document/payment itself); without it the posting is its own transaction.
  async postPaymentReceived(companyId: string, paymentId: string, tx?: Tx): Promise<void> {
    const db = tx ?? this.prisma;
    const payment = await db.payment.findFirst({
      where: { id: paymentId, companyId },
      include: { salesOrder: true, client: { select: { name: true } } },
    });
    if (!payment || (!payment.salesOrder && !payment.client)) return;

    // DR Cash/Bank (what came in) + DR TDS Receivable (what the customer kept
    // back for IRD) / CR Accounts Receivable (both: what this cleared).
    // No bill = the client paying off their opening balance (never any TDS).
    // A floating-rate foreign bill: the money that came in (amount + forexDiff)
    // differs from what it cleared — more is an exchange gain, less a loss.
    const cash = Number(payment.amount);
    const tds = Number(payment.tdsAmount);
    const diff = Number(payment.forexDiff ?? 0);
    const invoice = payment.salesOrder?.invoiceNumber;
    const fxNote = `Exchange ${diff > 0 ? 'gain' : 'loss'} — Invoice #${invoice}${payment.exchangeRate ? ` (rate ${Number(payment.exchangeRate)})` : ''}`;
    await this.postLines(tx, companyId, {
      date: new Date(payment.dateAd),
      description: payment.salesOrder ? `Payment received for Invoice #${invoice}` : `Payment received from ${payment.client!.name} — opening balance`,
      referenceType: 'PAYMENT', referenceId: paymentId,
      lines: [
        { ...(await this.moneyLineTx(tx, companyId, payment.paymentMethod, payment.bankAccountId, 'IN')), debit: cash + diff },
        { account: SYSTEM_ACCOUNTS.TDS_RECEIVABLE, type: 'ASSET', debit: tds, description: `TDS kept back by customer — Invoice #${invoice}` },
        { account: SYSTEM_ACCOUNTS.FOREX_LOSS, type: 'EXPENSE', debit: diff < 0 ? -diff : 0, description: fxNote },
        { account: SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE, type: 'ASSET', credit: cash + tds },
        { account: SYSTEM_ACCOUNTS.FOREX_GAIN, type: 'INCOME', credit: diff > 0 ? diff : 0, description: fxNote },
      ],
    });
  }

  // ─── Payment Made (Purchase) ──────────────────────────────────────────────────

  // Pass `tx` to post inside the caller's transaction (all-or-nothing with the
  // document/payment itself); without it the posting is its own transaction.
  async postPaymentMade(companyId: string, paymentId: string, tx?: Tx): Promise<void> {
    const db = tx ?? this.prisma;
    const payment = await db.payment.findFirst({
      where: { id: paymentId, companyId },
      include: { purchaseOrder: true, vendor: { select: { name: true } } },
    });
    if (!payment || (!payment.purchaseOrder && !payment.vendor)) return;

    // DR Accounts Payable (what this cleared) / CR Cash/Bank (what went out)
    // + CR TDS Payable (what was kept back, owed to IRD).
    // No bill = paying off the vendor's opening balance (never any TDS).
    // A floating-rate foreign bill: the money that went out (amount + forexDiff)
    // differs from what it cleared — more is an exchange loss, less a gain.
    const cash = Number(payment.amount);
    const tds = Number(payment.tdsAmount);
    const diff = Number(payment.forexDiff ?? 0);
    const po = payment.purchaseOrder?.orderNumber;
    const fxNote = `Exchange ${diff > 0 ? 'loss' : 'gain'} — PO #${po}${payment.exchangeRate ? ` (rate ${Number(payment.exchangeRate)})` : ''}`;
    await this.postLines(tx, companyId, {
      date: new Date(payment.dateAd),
      description: payment.purchaseOrder ? `Payment to vendor for PO #${po}` : `Payment to ${payment.vendor!.name} — opening balance`,
      referenceType: 'PAYMENT', referenceId: paymentId,
      lines: [
        { account: SYSTEM_ACCOUNTS.ACCOUNTS_PAYABLE, type: 'LIABILITY', debit: cash + tds },
        { account: SYSTEM_ACCOUNTS.FOREX_LOSS, type: 'EXPENSE', debit: diff > 0 ? diff : 0, description: fxNote },
        { ...(await this.moneyLineTx(tx, companyId, payment.paymentMethod, payment.bankAccountId, 'OUT')), credit: cash + diff },
        { account: SYSTEM_ACCOUNTS.TDS_PAYABLE, type: 'LIABILITY', credit: tds, description: `TDS kept back — PO #${po}` },
        { account: SYSTEM_ACCOUNTS.FOREX_GAIN, type: 'INCOME', credit: diff < 0 ? -diff : 0, description: fxNote },
      ],
    });
  }

  // Tax deposited with IRD: DR TDS Payable (or Tax Payable for salary tax) /
  // CR Cash or Bank.
  async postTaxDepositTx(tx: Tx, companyId: string, deposit: { id: string; kind: string; amount: unknown; paymentMethod: string; dateAd: Date; reference: string | null; bankAccountId?: string | null }) {
    const amount = Number(deposit.amount);
    // Cash, or the bank it was paid from (older deposits: the shared "Bank Account").
    const paidFrom = deposit.paymentMethod === 'CASH'
      ? { account: SYSTEM_ACCOUNTS.CASH_IN_HAND, type: 'ASSET' }
      : await this.bankLineTx(tx, companyId, deposit.bankAccountId);
    const payable = deposit.kind === 'SALARY_TAX' ? SYSTEM_ACCOUNTS.TAX_PAYABLE : SYSTEM_ACCOUNTS.TDS_PAYABLE;
    const label = deposit.kind === 'SALARY_TAX' ? 'Salary tax deposited with IRD' : 'TDS deposited with IRD';
    await this.postLines(tx, companyId, {
      date: deposit.dateAd, description: deposit.reference ? `${label} (${deposit.reference})` : label,
      referenceType: 'TAX_DEPOSIT', referenceId: deposit.id,
      lines: [
        { account: payable, type: 'LIABILITY', debit: amount },
        { ...paidFrom, credit: amount },
      ],
    });
  }

  // Current balance of a tax account (0 if it was never used).
  async taxAccountBalance(companyId: string, key: 'TDS_PAYABLE' | 'TAX_PAYABLE' | 'TDS_RECEIVABLE', tx?: Tx): Promise<number> {
    const db = tx ?? this.prisma;
    const acc = await db.ledgerAccount.findFirst({ where: { companyId, accountName: SYSTEM_ACCOUNTS[key] }, select: { currentBalance: true } });
    return Math.round(Number(acc?.currentBalance ?? 0) * 100) / 100;
  }

  // Posts balanced lines (debits = credits, checked) in one go; zero lines are
  // skipped. Accounts are system accounts, created on first use. Lines on the
  // same account are applied in order, so each entry's running balance is right.
  async postLines(
    tx: Tx | undefined,
    companyId: string,
    entry: {
      date: Date; description: string; referenceType: string; referenceId: string;
      // accountId: post to that exact account (a company bank's own ledger account).
      lines: { account: string; type: string; accountId?: string; debit?: number; credit?: number; description?: string }[];
    },
  ): Promise<void> {
    const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
    const lines = entry.lines
      .map((l) => ({ ...l, debit: r2(l.debit ?? 0), credit: r2(l.credit ?? 0) }))
      .filter((l) => l.debit > 0 || l.credit > 0);
    const dr = r2(lines.reduce((t, l) => t + l.debit, 0));
    const cr = r2(lines.reduce((t, l) => t + l.credit, 0));
    if (dr !== cr) throw new BadRequestException(`Ledger posting does not balance (${dr} vs ${cr})`);
    if (!lines.length) return;
    await this.assertOpenTx(tx ?? this.prisma, companyId, [entry.date]);
    const run = async (d: Tx) => {
      const dateBs = adToBs(entry.date);
      for (const l of lines) {
        const account = l.accountId ? { id: l.accountId } : await this.getOrCreateSystemAccount(companyId, l.account, l.type, d);
        const fresh = await d.ledgerAccount.findUniqueOrThrow({ where: { id: account.id }, select: { currentBalance: true, accountType: true } });
        const delta = this.ledgerDelta(fresh.accountType, l.debit, l.credit);
        await d.ledgerEntry.create({
          data: {
            companyId, accountId: account.id, dateAd: entry.date, dateBs, description: l.description ?? entry.description,
            debit: l.debit, credit: l.credit, balance: Number(fresh.currentBalance) + delta,
            referenceType: entry.referenceType, referenceId: entry.referenceId, isAutoPosted: true,
          },
        });
        await d.ledgerAccount.update({ where: { id: account.id }, data: { currentBalance: { increment: delta } } });
      }
    };
    if (tx) await run(tx);
    else await this.prisma.$transaction((d) => run(d));
  }

  // ─── Cheque Cleared ───────────────────────────────────────────────────────────

  // Standalone entry point (cheque not linked to a Transaction) — wraps its own transaction.
  async postChequeCleared(companyId: string, chequeId: string): Promise<void> {
    return this.prisma.$transaction((tx) => this.postChequeClearedTx(tx, companyId, chequeId));
  }

  // Nested entry point — lets ChequeServiceImpl.updateStatus() post this as part of
  // the SAME atomic write as the cheque's own status change, so a thrown error here
  // rolls back the status change too instead of leaving them inconsistent.
  async postChequeClearedTx(tx: Tx, companyId: string, chequeId: string): Promise<void> {
    const cheque = await tx.cheque.findFirst({ where: { id: chequeId, companyId } });
    if (!cheque) return;

    const date = nepalDay();
    const dateBs = adToBs(date);
    const amount = Number(cheque.amount);

    const [bankAccount, counterAccount] = await Promise.all([
      this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.BANK, 'ASSET'),
      cheque.isReceivable
        ? this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE, 'ASSET')
        : this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.ACCOUNTS_PAYABLE, 'LIABILITY'),
    ]);

    if (cheque.isReceivable) {
      // Received cheque cleared: DR Bank, CR Accounts Receivable
      await tx.ledgerEntry.create({
        data: {
          companyId, accountId: bankAccount.id, dateAd: date, dateBs,
          description: `Cheque #${cheque.chequeNumber} cleared — ${cheque.partyName}`,
          debit: amount, credit: 0,
          balance: Number(bankAccount.currentBalance) + amount,
          referenceType: 'CHEQUE', referenceId: chequeId, isAutoPosted: true,
        },
      });
      await tx.ledgerEntry.create({
        data: {
          companyId, accountId: counterAccount.id, dateAd: date, dateBs,
          description: `Cheque #${cheque.chequeNumber} cleared — ${cheque.partyName}`,
          debit: 0, credit: amount,
          balance: Number(counterAccount.currentBalance) - amount,
          referenceType: 'CHEQUE', referenceId: chequeId, isAutoPosted: true,
        },
      });
      await tx.ledgerAccount.update({ where: { id: bankAccount.id }, data: { currentBalance: { increment: amount } } });
      await tx.ledgerAccount.update({ where: { id: counterAccount.id }, data: { currentBalance: { decrement: amount } } });
    } else {
      // Issued cheque cleared: DR Accounts Payable, CR Bank
      await tx.ledgerEntry.create({
        data: {
          companyId, accountId: counterAccount.id, dateAd: date, dateBs,
          description: `Cheque #${cheque.chequeNumber} cleared — ${cheque.partyName}`,
          debit: amount, credit: 0,
          balance: Number(counterAccount.currentBalance) - amount,
          referenceType: 'CHEQUE', referenceId: chequeId, isAutoPosted: true,
        },
      });
      await tx.ledgerEntry.create({
        data: {
          companyId, accountId: bankAccount.id, dateAd: date, dateBs,
          description: `Cheque #${cheque.chequeNumber} cleared — ${cheque.partyName}`,
          debit: 0, credit: amount,
          balance: Number(bankAccount.currentBalance) - amount,
          referenceType: 'CHEQUE', referenceId: chequeId, isAutoPosted: true,
        },
      });
      await tx.ledgerAccount.update({ where: { id: counterAccount.id }, data: { currentBalance: { decrement: amount } } });
      await tx.ledgerAccount.update({ where: { id: bankAccount.id }, data: { currentBalance: { decrement: amount } } });
    }
  }

  // ─── Payroll ──────────────────────────────────────────────────────────────────
  // Split into two stages so payroll can be computed automatically every month
  // without waiting for anyone to click "Mark Paid":
  //  - Accrual (postPayrollAccrualTx): posted the moment a payroll row is first
  //    computed. Recognizes the expense and the liability to the employee
  //    (Salary Payable) — money hasn't actually been disbursed yet.
  //  - Settlement (postPayrollSettlementTx): posted when "Mark Paid" is clicked
  //    (still a manual, per-employee action). Clears Salary Payable via Cash —
  //    the actual disbursement.
  // This mirrors the same accrual/settlement split used for Fee Receivable and
  // for Transaction Pending→Completed elsewhere in this file.

  async postPayrollAccrual(companyId: string, payrollId: string): Promise<void> {
    return this.prisma.$transaction((tx) => this.postPayrollAccrualTx(tx, companyId, payrollId));
  }

  async postPayrollAccrualTx(tx: Tx, companyId: string, payrollId: string): Promise<void> {
    const payroll = await tx.payroll.findFirst({
      where: { id: payrollId, companyId },
      include: { employee: { select: { name: true } } },
    });
    if (!payroll) return;

    // Booked in the month it is for: its last day (or today, while the month is still running).
    const date = payrollDate(payroll.month);
    // Salary earned = gross − absent / short-hours deductions + overtime + Dashain bonus.
    const bonus = Number(payroll.bonusAmount);
    const effectiveGross = Number(payroll.grossSalary) - Number(payroll.absentDeduction) - Number(payroll.hoursShortfallDeduction)
      + Number(payroll.overtimeAmount) + bonus;
    const ssfEmployer = Number(payroll.ssfEmployer);
    const totalSsf = Number(payroll.ssfEmployee) + ssfEmployer;
    const who = `${payroll.month} — ${payroll.employee.name}`;
    // DR Salary Expense (earned) + DR SSF Expense (employer's share)
    //   / CR SSF Payable (both shares) + CR Tax Payable (salary tax) + CR Salary Payable (net)
    //   + CR Other Payroll Deductions (advance recovery, fines… withheld for someone else)
    await this.postLines(tx, companyId, {
      date, description: `Payroll ${who}`, referenceType: 'PAYROLL_ACCRUAL', referenceId: payrollId,
      lines: [
        { account: SYSTEM_ACCOUNTS.SALARY_EXPENSE, type: 'EXPENSE', debit: effectiveGross },
        { account: SYSTEM_ACCOUNTS.SSF_EXPENSE, type: 'EXPENSE', debit: ssfEmployer, description: `SSF Employer Contribution ${who}` },
        { account: SYSTEM_ACCOUNTS.SSF_PAYABLE, type: 'LIABILITY', credit: totalSsf, description: `SSF Payable ${who}` },
        { account: SYSTEM_ACCOUNTS.TAX_PAYABLE, type: 'LIABILITY', credit: Number(payroll.pit), description: `PIT Withheld ${who}` },
        { account: SYSTEM_ACCOUNTS.SALARY_PAYABLE, type: 'LIABILITY', credit: Number(payroll.netSalary), description: `Net Salary Payable ${who}` },
        { account: SYSTEM_ACCOUNTS.PAYROLL_DEDUCTIONS, type: 'LIABILITY', credit: Number(payroll.otherDeductions ?? 0), description: `Other Deductions ${who}` },
      ],
    });
  }


  // Reverses the accrual for a payroll row (used when recalculating a not-yet-paid
  // payroll — attendance/adjustments changed the numbers, so the old accrual must
  // be undone before the new one posts) — thin wrapper over reverseEntriesTx.
  async reversePayrollAccrualTx(tx: Tx, companyId: string, payrollId: string): Promise<void> {
    await this.reverseEntriesTx(tx, companyId, 'PAYROLL_ACCRUAL', payrollId);
  }

  async postPayrollSettlement(companyId: string, payrollId: string): Promise<void> {
    return this.prisma.$transaction((tx) => this.postPayrollSettlementTx(tx, companyId, payrollId));
  }

  // DR Salary Payable, CR Cash / bank — clears the liability the accrual created,
  // via the actual disbursement. Called from markAsPaid(), still a manual,
  // per-employee action.
  async postPayrollSettlementTx(tx: Tx, companyId: string, payrollId: string): Promise<void> {
    const payroll = await tx.payroll.findFirst({
      where: { id: payrollId, companyId },
      include: { employee: { select: { name: true } } },
    });
    if (!payroll) return;
    // DR Salary Payable / CR Cash in Hand or the bank it was paid from — on the day it is paid.
    const money = await this.moneyLineTx(tx, companyId, payroll.paymentMethod ?? 'CASH', payroll.bankAccountId, 'OUT');
    const amount = Number(payroll.netSalary);
    await this.postLines(tx, companyId, {
      date: nepalDay(), description: `Net Salary Paid ${payroll.month} — ${payroll.employee.name}`,
      referenceType: 'PAYROLL', referenceId: payrollId,
      lines: [
        { account: SYSTEM_ACCOUNTS.SALARY_PAYABLE, type: 'LIABILITY', debit: amount },
        { ...money, credit: amount },
      ],
    });
  }

  // ─── Bank Guarantee ───────────────────────────────────────────────────────────
  // A guarantee itself is only a promise, so it is not booked. What is booked
  // is the real money around it (all under the guarantee's own reference):
  //   ISSUE    margin blocked: DR BG Margin (held by bank) / CR bank
  //            commission:     DR Bank Charges / CR bank
  //   EXTEND   more commission: DR Bank Charges / CR bank
  //   RELEASE  margin back:    DR bank / CR BG Margin  (released or expired)
  //   CLAIM    given by us:    DR Guarantee Claims (loss) / CR BG Margin (up to the margin) + CR bank (the rest);
  //                            margin left over comes back to the bank
  //            received by us: DR bank / CR Guarantee Claims Received
  async postBankGuaranteeTx(
    tx: Tx,
    companyId: string,
    bg: { id: string; bgNumber: string; partyName: string; direction: string; bankAccountId: string | null; marginAmount: number },
    event: { type: 'ISSUE' | 'EXTEND' | 'RELEASE' | 'CLAIM'; date: Date; commission?: number; claim?: number },
  ) {
    const bank = await this.bankLineTx(tx, companyId, bg.bankAccountId);
    const margin = { account: SYSTEM_ACCOUNTS.BG_MARGIN, type: 'ASSET' };
    const label = `Bank guarantee ${bg.bgNumber} — ${bg.partyName}`;
    const post = (description: string, lines: { account: string; type: string; accountId?: string; debit?: number; credit?: number }[]) =>
      this.postLines(tx, companyId, { date: event.date, description, referenceType: 'BANK_GUARANTEE', referenceId: bg.id, lines });
    const given = bg.direction === 'GIVEN';

    if (event.type === 'ISSUE' || event.type === 'EXTEND') {
      if (given && event.type === 'ISSUE' && bg.marginAmount > 0) {
        await post(`Margin held by bank — ${label}`, [{ ...margin, debit: bg.marginAmount }, { ...bank, credit: bg.marginAmount }]);
      }
      if (given && (event.commission ?? 0) > 0) {
        await post(`${event.type === 'EXTEND' ? 'Extension commission' : 'Commission'} — ${label}`, [
          { account: SYSTEM_ACCOUNTS.BANK_CHARGES, type: 'EXPENSE', debit: event.commission },
          { ...bank, credit: event.commission },
        ]);
      }
      return;
    }
    if (event.type === 'RELEASE') {
      if (given && bg.marginAmount > 0) {
        await post(`Margin returned — ${label}`, [{ ...bank, debit: bg.marginAmount }, { ...margin, credit: bg.marginAmount }]);
      }
      return;
    }
    const claim = Math.round((event.claim ?? 0) * 100) / 100;
    if (!(claim > 0)) return;
    if (given) {
      const fromMargin = Math.min(bg.marginAmount, claim);
      await post(`Claimed by ${bg.partyName} — ${label}`, [
        { account: SYSTEM_ACCOUNTS.BG_CLAIMS_LOSS, type: 'EXPENSE', debit: claim },
        { ...margin, credit: fromMargin },
        { ...bank, credit: claim - fromMargin },
      ]);
      const leftOver = bg.marginAmount - fromMargin;
      if (leftOver > 0) await post(`Margin returned — ${label}`, [{ ...bank, debit: leftOver }, { ...margin, credit: leftOver }]);
    } else {
      await post(`Claimed from ${bg.partyName}'s bank — ${label}`, [
        { ...bank, debit: claim },
        { account: SYSTEM_ACCOUNTS.BG_CLAIMS_INCOME, type: 'INCOME', credit: claim },
      ]);
    }
  }

  // ─── Manual Journal Entry ─────────────────────────────────────────────────────
  // User-entered postings from the Ledger "New Entry" / Transactions "Add to
  // Ledger" UIs. Always creates a balanced debit+credit pair in one transaction —
  // never a single-sided row — and updates both accounts' currentBalance
  // correctly according to each account's normal-balance side (debit-normal for
  // ASSET/EXPENSE, credit-normal for LIABILITY/EQUITY/INCOME).

  // Standalone entry point (Ledger "New Entry" UI) — wraps its own transaction.
  async postManualJournalEntry(
    companyId: string,
    params: { debitAccountId: string; creditAccountId: string; amount: number; dateAd: string; description?: string; referenceType?: string; referenceId?: string },
  ) {
    return this.prisma.$transaction((tx) => this.postManualJournalEntryTx(tx, companyId, params));
  }

  // Nested entry point — callers that need the posting to be part of a larger
  // atomic transaction (e.g. TransactionServiceImpl.create) pass their own `tx`.
  async postManualJournalEntryTx(
    tx: Tx,
    companyId: string,
    params: { debitAccountId: string; creditAccountId: string; amount: number; dateAd: string; description?: string; referenceType?: string; referenceId?: string },
  ) {
    const { debitAccountId, creditAccountId, amount, dateAd, description } = params;
    // Closing / reopening a year posts inside that year; nothing else may.
    if (!String(params.referenceType ?? '').startsWith('FISCAL_YEAR_CLOSE')) await this.assertOpenTx(tx, companyId, [new Date(dateAd)]);
    if (debitAccountId === creditAccountId) {
      throw new BadRequestException('Debit and credit accounts must be different');
    }
    if (!(amount > 0)) {
      throw new BadRequestException('Amount must be greater than zero');
    }

    const [debitAccount, creditAccount] = await Promise.all([
      tx.ledgerAccount.findFirst({ where: { id: debitAccountId, companyId } }),
      tx.ledgerAccount.findFirst({ where: { id: creditAccountId, companyId } }),
    ]);
    if (!debitAccount || !creditAccount) throw new BadRequestException('Account not found');

    const date = new Date(dateAd);
    const dateBs = adToBs(date);
    const referenceType = params.referenceType ?? 'MANUAL_JOURNAL';
    const referenceId = params.referenceId ?? randomUUID();
    const debitDelta = this.ledgerDelta(debitAccount.accountType, amount, 0);
    const creditDelta = this.ledgerDelta(creditAccount.accountType, 0, amount);

    const debitEntry = await tx.ledgerEntry.create({
      data: {
        companyId, accountId: debitAccount.id, dateAd: date, dateBs, description,
        debit: amount, credit: 0,
        balance: Number(debitAccount.currentBalance) + debitDelta,
        referenceType, referenceId, isAutoPosted: false,
      },
    });
    await tx.ledgerEntry.create({
      data: {
        companyId, accountId: creditAccount.id, dateAd: date, dateBs, description,
        debit: 0, credit: amount,
        balance: Number(creditAccount.currentBalance) + creditDelta,
        referenceType, referenceId, isAutoPosted: false,
      },
    });
    await tx.ledgerAccount.update({ where: { id: debitAccount.id }, data: { currentBalance: { increment: debitDelta } } });
    await tx.ledgerAccount.update({ where: { id: creditAccount.id }, data: { currentBalance: { increment: creditDelta } } });

    return debitEntry;
  }

  // Deletes a manual journal entry and its paired leg together, reversing both
  // accounts' balances — prevents the imbalance that deleting only one row would cause.
  async reverseManualJournalEntry(companyId: string, entry: { id: string; accountId: string; referenceType: string | null; referenceId: string | null }) {
    const siblings = entry.referenceType && entry.referenceId
      ? await this.prisma.ledgerEntry.findMany({ where: { companyId, referenceType: entry.referenceType, referenceId: entry.referenceId } })
      : [entry as any];

    const accounts = await this.prisma.ledgerAccount.findMany({ where: { id: { in: siblings.map((s: any) => s.accountId) } } });
    const accountById = new Map(accounts.map((a) => [a.id, a]));

    return this.prisma.$transaction([
      ...siblings.map((s: any) => this.prisma.ledgerEntry.delete({ where: { id: s.id } })),
      ...siblings.map((s: any) => {
        const acc = accountById.get(s.accountId);
        const delta = acc ? this.ledgerDelta(acc.accountType, Number(s.debit), Number(s.credit)) : 0;
        return this.prisma.ledgerAccount.update({ where: { id: s.accountId }, data: { currentBalance: { decrement: delta } } });
      }),
    ]);
  }

  // Tx-aware sibling of reverseManualJournalEntry — used when a status change
  // (e.g. a transaction going PENDING → COMPLETED, or → CANCELLED) needs to undo
  // whatever was previously posted for it as part of the SAME atomic update, not
  // as a separate standalone call. No-ops cleanly if nothing was ever posted.
  async reverseEntriesTx(tx: Tx, companyId: string, referenceType: string, referenceId: string) {
    const siblings = await tx.ledgerEntry.findMany({ where: { companyId, referenceType, referenceId } });
    if (siblings.length === 0) return;
    await this.assertOpenTx(tx, companyId, siblings.map((s) => s.dateAd));

    const accounts = await tx.ledgerAccount.findMany({ where: { id: { in: siblings.map((s) => s.accountId) } } });
    const accountById = new Map(accounts.map((a) => [a.id, a]));

    for (const s of siblings) {
      await tx.ledgerEntry.delete({ where: { id: s.id } });
      const acc = accountById.get(s.accountId);
      const delta = acc ? this.ledgerDelta(acc.accountType, Number(s.debit), Number(s.credit)) : 0;
      await tx.ledgerAccount.update({ where: { id: s.accountId }, data: { currentBalance: { decrement: delta } } });
    }
  }

  // A payment whose cheque bounced (or was cancelled): its entries stay, and the
  // exact opposite is booked on the day it happened (PAYMENT_VOID, same id), so
  // the ledger shows the cheque coming in and going back out.
  async voidPaymentTx(tx: Tx, companyId: string, paymentId: string, date: Date, description: string) {
    const entries = await tx.ledgerEntry.findMany({ where: { companyId, referenceType: 'PAYMENT', referenceId: paymentId }, include: { account: { select: { accountName: true, accountType: true } } } });
    if (!entries.length) return;
    await this.postLines(tx, companyId, {
      date, description, referenceType: 'PAYMENT_VOID', referenceId: paymentId,
      lines: entries.map((e) => ({ account: e.account.accountName, type: e.account.accountType, accountId: e.accountId, debit: Number(e.credit), credit: Number(e.debit) })),
    });
  }

  // A cancelled bill or note (VAT Act s.29: never deleted or altered): its
  // entries stay where they are, and the exact opposite of each is booked on
  // the cancel day under `${referenceType}_CANCEL` (same id). A VAT period
  // already filed is never rewritten; the ledger shows the document and its
  // cancellation. Refuses to run twice for the same document.
  async reverseAsOfTx(tx: Tx, companyId: string, referenceType: string, referenceId: string, date: Date, description: string) {
    const cancelType = `${referenceType}_CANCEL`;
    if (await tx.ledgerEntry.count({ where: { companyId, referenceType: cancelType, referenceId } })) {
      throw new BadRequestException('This document is already cancelled in the ledger');
    }
    const entries = await tx.ledgerEntry.findMany({
      where: { companyId, referenceType, referenceId },
      include: { account: { select: { accountName: true, accountType: true } } },
      orderBy: { createdAt: 'asc' },
    });
    if (!entries.length) return;
    await this.postLines(tx, companyId, {
      date, description, referenceType: cancelType, referenceId,
      lines: entries.map((e) => ({
        account: e.account.accountName, type: e.account.accountType, accountId: e.accountId,
        debit: Number(e.credit), credit: Number(e.debit), description: `Cancelled — ${e.description}`,
      })),
    });
  }

  // ─── Returns (credit note on a sale / debit note on a purchase) ─────────────
  // Credit note:  DR Sales Returns (before VAT) + DR VAT Payable (VAT)  /  CR Accounts Receivable (total)
  //   refund:     DR Accounts Receivable / CR Cash|Bank   (money given back to the customer)
  // Debit note:   DR Accounts Payable (total)  /  CR Purchase Returns (before VAT) + CR VAT Receivable (VAT)
  //   refund:     DR Cash|Bank / CR Accounts Payable      (the vendor gives money back)
  // Everything sits under the note's own reference, so cancelling it is one reverseEntriesTx.
  async postReturnNoteTx(
    tx: Tx,
    companyId: string,
    note: { kind: 'CREDIT' | 'DEBIT'; id: string; number: string; reason: string; partyName: string; date: Date; net: number; vat: number; refund: number; refundMethod: string | null; refundBankAccountId?: string | null },
  ) {
    const referenceType = note.kind === 'CREDIT' ? 'CREDIT_NOTE' : 'DEBIT_NOTE';
    const label = note.kind === 'CREDIT' ? 'Credit Note' : 'Debit Note';
    const total = note.net + note.vat;
    const lines = note.kind === 'CREDIT'
      ? [
          { account: SYSTEM_ACCOUNTS.SALES_RETURNS, type: 'EXPENSE', debit: note.net },
          { account: SYSTEM_ACCOUNTS.VAT_PAYABLE, type: 'LIABILITY', debit: note.vat, description: `VAT on return — ${label} #${note.number}` },
          { account: SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE, type: 'ASSET', credit: total },
        ]
      : [
          { account: SYSTEM_ACCOUNTS.ACCOUNTS_PAYABLE, type: 'LIABILITY', debit: total },
          { account: SYSTEM_ACCOUNTS.PURCHASE_RETURNS, type: 'INCOME', credit: note.net },
          { account: SYSTEM_ACCOUNTS.VAT_RECEIVABLE, type: 'ASSET', credit: note.vat, description: `VAT on return — ${label} #${note.number}` },
        ];
    await this.postLines(tx, companyId, {
      date: note.date, description: `${label} #${note.number} — ${note.partyName}: ${note.reason}`,
      referenceType, referenceId: note.id, lines,
    });
    if (note.refund > 0) {
      // A refund by cheque is treated as bank money straight away.
      const money = await this.moneyLineTx(tx, companyId, note.refundMethod === 'CHEQUE' ? 'BANK_TRANSFER' : (note.refundMethod ?? 'CASH'), note.refundBankAccountId ?? null, 'IN');
      await this.postLines(tx, companyId, {
        date: note.date,
        description: note.kind === 'CREDIT' ? `Refund to ${note.partyName} — ${label} #${note.number}` : `Refund from ${note.partyName} — ${label} #${note.number}`,
        referenceType, referenceId: note.id,
        lines: note.kind === 'CREDIT'
          ? [{ account: SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE, type: 'ASSET', debit: note.refund }, { ...money, credit: note.refund }]
          : [{ ...money, debit: note.refund }, { account: SYSTEM_ACCOUNTS.ACCOUNTS_PAYABLE, type: 'LIABILITY', credit: note.refund }],
      });
    }
  }

  // ─── Closed fiscal years are locked ─────────────────────────────────────────────
  // Once a year is closed (Settings → Fiscal Year), nothing dated inside it can
  // be posted or taken out — its profit already went to Retained Earnings.
  async assertOpenTx(db: Tx | PrismaService, companyId: string, dates: (Date | string)[]) {
    if (!dates.length) return;
    const closes = await db.fiscalYearClose.findMany({ where: { companyId, reopenedAt: null }, select: { fiscalYear: true } });
    if (!closes.length) return;
    const closed = new Set(closes.map((c) => c.fiscalYear));
    for (const d of dates) {
      const fy = bsFiscalYearOfAd(new Date(d));
      if (closed.has(fy)) throw new BadRequestException(`Fiscal year ${fy} is closed — reopen it in Settings → Fiscal Year to change anything dated in it`);
    }
  }

  // ─── Company bank accounts ─────────────────────────────────────────────────────
  // Each bank / wallet account the company adds has its own ledger account, so
  // "Nabil Bank" and "NIC Asia" each show their real balance. Created on first
  // use; the money already in it (openingBalance) is posted then:
  //   DR <the bank> / CR Opening Balance Equity.
  async ensureBankLedgerTx(tx: Tx, companyId: string, bankAccountId: string): Promise<string> {
    const bank = await tx.bankAccount.findFirst({ where: { id: bankAccountId, companyId } });
    if (!bank) throw new BadRequestException('Bank account not found');
    if (bank.ledgerAccountId) return bank.ledgerAccountId;
    const ledger = await tx.ledgerAccount.create({
      data: { companyId, accountName: bankLedgerName(bank), accountType: 'ASSET', openingBalance: 0, currentBalance: 0, isSystem: true },
    });
    await tx.bankAccount.update({ where: { id: bank.id }, data: { ledgerAccountId: ledger.id } });
    await this.postBankOpeningTx(tx, companyId, { id: bank.id, ledgerAccountId: ledger.id, name: bankLedgerName(bank), openingBalance: Number(bank.openingBalance), date: bank.createdAt });
    return ledger.id;
  }

  // Replaces the bank's opening-balance entry (editing it never doubles it).
  async postBankOpeningTx(tx: Tx, companyId: string, b: { id: string; ledgerAccountId: string; name: string; openingBalance: number; date: Date }) {
    await this.reverseEntriesTx(tx, companyId, 'BANK_OPENING', b.id);
    const amount = Math.round(Number(b.openingBalance) * 100) / 100;
    if (!amount) return;
    // A negative opening balance = overdraft.
    await this.postLines(tx, companyId, {
      date: nepalDay(b.date), description: `Opening balance — ${b.name}`, referenceType: 'BANK_OPENING', referenceId: b.id,
      lines: amount > 0
        ? [{ account: b.name, type: 'ASSET', accountId: b.ledgerAccountId, debit: amount }, { account: SYSTEM_ACCOUNTS.OPENING_BALANCE_EQUITY, type: 'EQUITY', credit: amount }]
        : [{ account: SYSTEM_ACCOUNTS.OPENING_BALANCE_EQUITY, type: 'EQUITY', debit: -amount }, { account: b.name, type: 'ASSET', accountId: b.ledgerAccountId, credit: -amount }],
    });
  }

  // Which bank account money goes through. Given one: it must be this
  // company's. None given: the only bank (or, for QR / wallet money, the only
  // account of any kind) is used; with none saved the shared "Bank Account"
  // (null); with several the user has to choose.
  async resolveBankAccountIdTx(tx: Tx, companyId: string, bankAccountId: string | null | undefined, method: string): Promise<string | null> {
    if (bankAccountId) {
      const bank = await tx.bankAccount.findFirst({ where: { id: bankAccountId, companyId }, select: { id: true } });
      if (!bank) throw new BadRequestException('Bank account not found');
      return bank.id;
    }
    if (method === 'CASH' || method === 'CREDIT') return null;
    const wallet = method === 'QR' || method === 'WALLET';
    const banks = await tx.bankAccount.findMany({ where: { companyId, ...(wallet ? {} : { paymentType: 'BANK' }) }, select: { id: true } });
    if (banks.length === 1) return banks[0].id;
    if (banks.length > 1) throw new BadRequestException(wallet ? 'Choose which bank / wallet account' : 'Choose which bank account');
    return null;
  }

  // The money side of a payment: Cash in Hand, Cheques in Hand / Issued for a
  // cheque not cleared yet, or the bank (its own account, else "Bank Account").
  async moneyLineTx(tx: Tx | undefined, companyId: string, method: string, bankAccountId: string | null | undefined, direction: 'IN' | 'OUT') {
    if (method === 'CASH') return { account: SYSTEM_ACCOUNTS.CASH_IN_HAND, type: 'ASSET' };
    if (method === 'CHEQUE') {
      return direction === 'IN'
        ? { account: SYSTEM_ACCOUNTS.CHEQUES_IN_HAND, type: 'ASSET' }
        : { account: SYSTEM_ACCOUNTS.CHEQUES_ISSUED, type: 'LIABILITY' };
    }
    return this.bankLineTx(tx, companyId, bankAccountId);
  }

  async bankLineTx(tx: Tx | undefined, companyId: string, bankAccountId: string | null | undefined): Promise<{ account: string; type: string; accountId?: string }> {
    if (!bankAccountId) return { account: SYSTEM_ACCOUNTS.BANK, type: 'ASSET' };
    const run = (d: Tx) => this.ensureBankLedgerTx(d, companyId, bankAccountId);
    const accountId = tx ? await run(tx) : await this.prisma.$transaction(run);
    return { account: 'bank', type: 'ASSET', accountId };
  }

  // A cheque clears: the money really moves.
  //   received: DR the bank / CR Cheques in Hand       issued: DR Cheques Issued / CR the bank
  async postChequeClearTx(tx: Tx, companyId: string, c: { id: string; number: string; partyName: string; amount: number; received: boolean; bankAccountId: string | null; date: Date }) {
    const bank = await this.bankLineTx(tx, companyId, c.bankAccountId);
    await this.postLines(tx, companyId, {
      date: c.date,
      description: c.received ? `Cheque ${c.number} from ${c.partyName} cleared` : `Cheque ${c.number} to ${c.partyName} cleared`,
      referenceType: 'CHEQUE', referenceId: c.id,
      lines: c.received
        ? [{ ...bank, debit: c.amount }, { account: SYSTEM_ACCOUNTS.CHEQUES_IN_HAND, type: 'ASSET', credit: c.amount }]
        : [{ account: SYSTEM_ACCOUNTS.CHEQUES_ISSUED, type: 'LIABILITY', debit: c.amount }, { ...bank, credit: c.amount }],
    });
  }

  // ─── Opening stock ────────────────────────────────────────────────────────────
  // Stock typed in when an item is first added (it was bought before the books
  // started): DR Opening Stock / CR Opening Balance Equity, at qty × purchase
  // price. Stock bought later comes in through a Purchase bill instead.
  // Re-posting replaces the old entry; 0 just removes it.
  async postOpeningStockTx(tx: Tx, companyId: string, p: { itemId: string; itemName: string; amount: number; date: Date }) {
    await this.reverseEntriesTx(tx, companyId, 'OPENING_STOCK', p.itemId);
    const amount = Math.round(Number(p.amount) * 100) / 100;
    if (!(amount > 0)) return;
    await this.postLines(tx, companyId, {
      date: p.date, description: `Opening stock — ${p.itemName}`,
      referenceType: 'OPENING_STOCK', referenceId: p.itemId,
      lines: [
        { account: SYSTEM_ACCOUNTS.OPENING_STOCK, type: 'ASSET', debit: amount },
        { account: SYSTEM_ACCOUNTS.OPENING_BALANCE_EQUITY, type: 'EQUITY', credit: amount },
      ],
    });
  }

  // ─── Vendor / Client Opening Balance ─────────────────────────────────────────
  // What a party already owed (or was owed) before being added to the books:
  //   vendor: DR Opening Balance Equity / CR Accounts Payable  (we owe them)
  //   client: DR Accounts Receivable / CR Opening Balance Equity (they owe us)
  // Re-posting replaces the earlier entry (reverse, then post), so editing the
  // amount never doubles it; 0 just removes it.
  async postOpeningBalanceTx(
    tx: Tx,
    companyId: string,
    params: { party: 'VENDOR' | 'CLIENT'; partyId: string; partyName: string; amount: number; date: Date },
  ): Promise<void> {
    await this.reverseEntriesTx(tx, companyId, 'OPENING_BALANCE', params.partyId);
    const amount = Math.round(Number(params.amount) * 100) / 100;
    if (!(amount > 0)) return;

    const [equity, control] = await Promise.all([
      this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.OPENING_BALANCE_EQUITY, 'EQUITY', tx),
      params.party === 'VENDOR'
        ? this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.ACCOUNTS_PAYABLE, 'LIABILITY', tx)
        : this.getOrCreateSystemAccount(companyId, SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE, 'ASSET', tx),
    ]);
    const [debitAccount, creditAccount] = params.party === 'VENDOR' ? [equity, control] : [control, equity];
    const description = `Opening balance — ${params.partyName}`;
    const dateBs = adToBs(params.date);
    const debitDelta = this.ledgerDelta(debitAccount.accountType, amount, 0);
    const creditDelta = this.ledgerDelta(creditAccount.accountType, 0, amount);

    await tx.ledgerEntry.create({
      data: {
        companyId, accountId: debitAccount.id, dateAd: params.date, dateBs, description,
        debit: amount, credit: 0, balance: Number(debitAccount.currentBalance) + debitDelta,
        referenceType: 'OPENING_BALANCE', referenceId: params.partyId, isAutoPosted: true,
      },
    });
    await tx.ledgerEntry.create({
      data: {
        companyId, accountId: creditAccount.id, dateAd: params.date, dateBs, description,
        debit: 0, credit: amount, balance: Number(creditAccount.currentBalance) + creditDelta,
        referenceType: 'OPENING_BALANCE', referenceId: params.partyId, isAutoPosted: true,
      },
    });
    await tx.ledgerAccount.update({ where: { id: debitAccount.id }, data: { currentBalance: { increment: debitDelta } } });
    await tx.ledgerAccount.update({ where: { id: creditAccount.id }, data: { currentBalance: { increment: creditDelta } } });
  }

  // ─── Party (vendor/customer) Running Ledger ────────────────────────────────────
  // Deliberately single-sided — NOT a balanced double-entry leg (the real
  // Cash/Bank/Payable/Receivable posting via postManualJournalEntryTx always
  // still happens separately and correctly reflects actual money movement).
  //
  // Behaves like a real running statement/passbook for that one vendor or
  // customer: Credit = an amount became outstanding (transaction is Pending —
  // "owed"), Debit = that outstanding amount got settled (transaction became
  // Completed, or a Pending amount was Cancelled). Every call ADDS a new line —
  // nothing is ever deleted or replaced — so the full history (owed, then
  // settled) stays visible, the same way a bank passbook never erases old rows.
  // See TransactionServiceImpl.sideForPartyLedgerTransition for exactly which
  // side gets posted on each status transition.
  //
  // Because these entries have no offsetting leg anywhere else in the ledger, a
  // future Trial Balance / Balance Sheet builder MUST exclude these accounts
  // (and their entries — referenceType 'TRANSACTION_MEMO') from formal totals,
  // or the books will not balance.
  async postPartyLedgerLineTx(
    tx: Tx,
    companyId: string,
    params: { partyAccountId: string; amount: number; dateAd: string; description?: string; referenceId?: string; side: 'CREDIT' | 'DEBIT' },
  ) {
    const account = await tx.ledgerAccount.findFirst({ where: { id: params.partyAccountId, companyId } });
    if (!account) return; // best-effort tracker — a bad id here must never break the real transaction

    const date = new Date(params.dateAd);
    const dateBs = adToBs(date);
    const amount = params.amount;
    const isCredit = params.side === 'CREDIT';
    const delta = this.ledgerDelta(account.accountType, isCredit ? 0 : amount, isCredit ? amount : 0);

    await tx.ledgerEntry.create({
      data: {
        companyId,
        accountId: account.id,
        dateAd: date,
        dateBs,
        description: params.description,
        debit: isCredit ? 0 : amount,
        credit: isCredit ? amount : 0,
        balance: Number(account.currentBalance) + delta,
        referenceType: 'TRANSACTION_MEMO',
        referenceId: params.referenceId,
        isAutoPosted: true,
      },
    });
    await tx.ledgerAccount.update({ where: { id: account.id }, data: { currentBalance: { increment: delta } } });
  }

  private debitNormal(accountType: string): boolean {
    return accountType === 'ASSET' || accountType === 'EXPENSE';
  }

  private ledgerDelta(accountType: string, debit: number, credit: number): number {
    const net = debit - credit;
    return this.debitNormal(accountType) ? net : -net;
  }

  // Runs a batch of ledger writes atomically: inside the caller's interactive
  // transaction when one is given (one by one — it is already atomic), else as
  // its own batch transaction.
  private async runAll(tx: Tx | undefined, build: (d: Tx | PrismaService) => Prisma.PrismaPromise<unknown>[]) {
    if (tx) {
      for (const op of build(tx)) await op;
      return;
    }
    await this.prisma.$transaction(build(this.prisma));
  }

  // ─── Internal ────────────────────────────────────────────────────────────────

  async getOrCreateSystemAccount(companyId: string, accountName: string, accountType: string, tx?: Tx) {
    const db = tx ?? this.prisma;
    const existing = await db.ledgerAccount.findFirst({
      where: { companyId, accountName },
    });
    if (existing) return existing;

    return db.ledgerAccount.create({
      data: {
        companyId,
        accountName,
        accountType: accountType as any,
        openingBalance: 0,
        currentBalance: 0,
        isSystem: true,
      },
    });
  }
}

// A payslip is booked on its BS month's last day, or today while that month is still running.
function payrollDate(month: string): Date {
  const [y, m] = month.split('-').map(Number);
  const next = bsToAd(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`);
  // bsToAd gives local midnight: read its local calendar day, then step back one day.
  const lastDay = new Date(Date.UTC(next.getFullYear(), next.getMonth(), next.getDate() - 1));
  const today = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date())}T00:00:00Z`);
  return lastDay < today ? lastDay : today;
}
