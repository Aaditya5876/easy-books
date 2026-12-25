import { assertPlanModule } from '../../../core/utils/plan-access';
import { Injectable, NotFoundException, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { assertCompanyHas, companyHas } from '../../../core/utils/plan-features';
import { assertTaskLink } from '../../../core/utils/task-link';
import { LedgerPostingService } from './ledger-posting.service';
import { nextDocumentNumber } from '../../../core/utils/doc-number';
import { NotificationServiceImpl } from './notification.service.impl';
import { MailService } from './mail.service';
import { EMAIL_RE, invoiceEmail } from '../../../core/utils/invoice-email';
import { pdfAttachment } from '../../../core/utils/pdf-attachment';
import { moveStockTx, notifyLowStock, StockMove } from '../../../core/utils/stock-moves';
import { printDesignOf, adToBs, billTds, netOfReturns, exportLineVat } from '@easy-books/shared';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import { billFilesById, fileBillMemoTx, filePaymentProofMemoTx, resyncQuotationMemosTx } from '../../../core/utils/memo-filing';
import { BillPayment, billStatus, parseBillPayment, parseDate, parsePayNow, payNowAmount, round2 } from '../../../core/utils/bill-payment';
import { parseTdsRate, tdsForBillPayment } from '../../../core/utils/tax-input';
import { dueDateFromTerms, parseDueDate } from '../../../core/utils/bill-details';
import { billVat, lineHsCodes, lineTypes, lineVatExempt } from '../../../core/utils/line-vat';
import { bucketDue, nepalDay, nepalToday, withDue } from '../../../core/utils/bills-due';
import { assertUnlockedEdit, LOCKED_SALE_FIELDS, parseCancelReason } from '../../../core/utils/bill-lock';
import { resolveClientTx } from '../../../core/utils/bill-party';
import { createBillJobTx } from '../../../core/utils/task-number';
import { recordPaymentChequeTx } from '../../../core/utils/cheques';
import { forexSettle, parseTrade, toNprItems } from '../../../core/utils/trade';

interface OrderItem {
  inventoryItemId?: string;
  description: string;
  quantity: number;
  unit?: string;
  unitPrice: number;
  discountPercent?: number;
}

interface CreateSalesOrderInput {
  taskId?: string | null;
  companyId: string;
  clientId?: string;
  clientName: string;
  clientContact?: string;
  clientAddress?: string;
  clientPanVat?: string;
  dateAd: string;
  isVat: boolean;
  laborCharges?: number;
  issuedBy?: string;
  notes?: string;
  attachments?: unknown; // [{ url }] from /api/v1/upload — see core/utils/bill-attachments.ts
  items: OrderItem[];
  // Received on the spot? Missing = udharo. See core/utils/bill-payment.ts (parsePayNow).
  payment?: unknown;
  // "Also create a workflow job" — a job filled from this bill, saved with it.
  createJob?: boolean;
  // TDS % the customer keeps back when paying (see core/utils/tax-input.ts).
  tdsRate?: unknown;
  // When what is still owed is due.
  dueDate?: unknown;
  // An invoice number typed by hand (e.g. a pre-printed bill book) instead of the next one in the series.
  manualInvoiceNumber?: unknown;
  // Export: { currency, exchangeRate, rateType, priceTerms, country,
  // declarationNumber, declarationDate, charges: [...] } — see core/utils/trade.ts.
  // Item prices are then in that currency; the sale is zero-rated.
  trade?: unknown;
}

interface RecordPaymentInput extends Record<string, unknown> {
  companyId: string;
  salesOrderId: string;
}

@Injectable()
export class SalesServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly notifications: NotificationServiceImpl,
    private readonly mail: MailService,
  ) {}

  // Each bill with `billFiles`: the files filed in Memo (📎 on the list).
  async findAll(companyId: string, filters?: { status?: string; clientId?: string }) {
    const bills = await this.prisma.salesOrder.findMany({
      where: {
        companyId,
        // Live bills, and cancelled ones (kept on record, shown marked).
        OR: [{ deletedAt: null }, { status: 'CANCELLED' }],
        ...(filters?.status ? { status: filters.status as any } : {}),
        ...(filters?.clientId ? { clientId: filters.clientId } : {}),
      },
      include: { items: true, client: { select: { name: true, abbreviation: true, email: true, phone: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const files = await billFilesById(this.prisma, companyId, 'sales', bills.map((b) => b.id));
    return bills.map((b) => ({ ...b, billFiles: files.get(b.id) ?? [] }));
  }

  async findOne(id: string, companyId: string) {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id, companyId },
      include: { items: true, payments: { include: { cheque: { select: { status: true } } } }, client: true, tradeCharges: { orderBy: { createdAt: 'asc' } } },
    });
    if (!order) throw new NotFoundException('Sales order not found');
    return order;
  }

  // A saved bill as the customer's copy: the bill, what is paid / returned,
  // the company's letterhead and its print design (Templates page).
  async printable(id: string, companyId: string) {
    const order = await this.prisma.salesOrder.findFirst({
      // A cancelled bill can still be printed (marked CANCELLED).
      where: { id, companyId, OR: [{ deletedAt: null }, { status: 'CANCELLED' }] },
      include: { items: { orderBy: { id: 'asc' } }, payments: { where: { voidedAt: null }, select: { amount: true } } },
    });
    if (!order) throw new NotFoundException('Sales order not found');
    const company = await this.prisma.company.findUnique({
      where: { id: order.companyId },
      select: { name: true, address: true, phone: true, email: true, panVat: true, logoUrl: true, isVatRegistered: true, irdBillingApprovalNumber: true, printDesign: true },
    });
    const { printDesign, ...letterhead } = company ?? ({} as any);
    const { payments, ...bill } = order;
    return { ...bill, company: letterhead, design: printDesignOf(printDesign) };
  }

  // Count one print of a bill (IRD invoice notice): the first is the original,
  // every later one a numbered copy. Atomic, so two prints at once never share a number.
  async markPrinted(id: string, companyId: string) {
    const { count } = await this.prisma.salesOrder.updateMany({
      where: { id, companyId, OR: [{ deletedAt: null }, { status: 'CANCELLED' }] },
      data: { printCount: { increment: 1 } },
    });
    if (!count) throw new NotFoundException('Sales order not found');
    const { printCount } = await this.prisma.salesOrder.findUniqueOrThrow({ where: { id }, select: { printCount: true } });
    return { printCount };
  }

  // Email a saved bill to the customer (to the address typed, which the page
  // fills from the client's record). Cancelled bills aren't sent.
  async emailInvoice(id: string, companyId: string, body: { to?: unknown; note?: unknown; pdf?: unknown }) {
    const to = String(body?.to ?? '').trim();
    if (!EMAIL_RE.test(to) || to.length > 254) throw new BadRequestException('Enter a valid email address');
    const note = body?.note == null ? '' : String(body.note).trim().slice(0, 1000);
    const bill = await this.prisma.salesOrder.findFirst({
      where: { id, companyId, deletedAt: null },
      include: { items: { orderBy: { id: 'asc' } } },
    });
    if (!bill) throw new NotFoundException('Sales order not found');
    if (bill.status === 'CANCELLED') throw new BadRequestException('A cancelled bill cannot be sent');
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { name: true, address: true, phone: true, email: true, panVat: true },
    });
    const attachments = pdfAttachment(body?.pdf, bill.invoiceNumber);
    const { subject, html } = invoiceEmail(bill, company, note);
    const sent = await this.mail.sendInvoice(to, subject, html, company?.email, attachments);
    if (!sent) throw new ServiceUnavailableException('The email could not be sent. Check the mail settings and try again.');
    return { sent: true, to };
  }

  // `inTx` runs inside the bill's own transaction, after the ledger posting —
  // callers that must change something together with the bill (closing a
  // Space) do it there, so both happen or neither does.
  async create(dto: CreateSalesOrderInput, inTx?: (tx: Prisma.TransactionClient, order: { id: string; totalAmount: unknown }) => Promise<void>) {
    const { companyId, items, laborCharges = 0, ...rest } = dto;
    let isVat = dto.isVat;

    if (!items || items.length === 0) throw new BadRequestException('Order must have at least one item');
    if (dto.createJob && rest.taskId) throw new BadRequestException('Link an existing job or create a new one — not both');
    if (dto.createJob || rest.taskId) await assertPlanModule(this.prisma, companyId, 'WORKFLOW', 'Workflow');
    const payNow = parsePayNow(dto.payment);
    // Proof of the money paid now (QR screenshot, cheque photo…), kept on the payment.
    const payNowProof = billAttachmentUrls(companyId, (dto.payment as { attachments?: unknown } | undefined)?.attachments);
    const dateAd = parseDate(dto.dateAd, 'Bill date');
    const tdsRate = parseTdsRate(dto.tdsRate);
    const trade = parseTrade(dto.trade, 'EXPORT');
    // Foreign-currency (import/export) bills are a Premium feature.
    if (trade) await assertCompanyHas(this.prisma, companyId, 'FEATURE_IMPORT_EXPORT');
    // Party payment terms set the due date only when the plan has them.
    const useTerms = await companyHas(this.prisma, companyId, 'FEATURE_PARTY_TERMS');
    const foreign = !!trade && trade.currency !== 'NPR';
    if (trade) {
      // A foreign customer keeps back no Nepal TDS. (VAT on an export: see exportLineVat below.)
      if (tdsRate > 0) throw new BadRequestException('No TDS is kept back on an export');
      if (foreign && laborCharges > 0) throw new BadRequestException('Add service charges of an export as invoice lines');
    }
    // Received in full: nothing is owed, so there is no due date.
    const dueDate = payNow.type === 'FULL' ? null : parseDueDate(dto.dueDate, dateAd);
    await assertTaskLink(this.prisma, companyId, rest.taskId);

    // ── Validate stock availability ────────────────────────────────────────────
    await this.validateStock(companyId, items);
    const attachmentUrls = billAttachmentUrls(companyId, dto.attachments);

    // ── Calculate totals ──────────────────────────────────────────────────────
    // Export priced in a foreign currency: lines converted to NPR at the bill's rate.
    const local = this.computeItems(items);
    const conv = foreign ? toNprItems(local.computedItems, trade!.exchangeRate) : null;
    const { computedItems: priced, subtotal, discountTotal } = conv ? { ...conv, computedItems: conv.items } : local;
    // VAT 13% on the taxable lines + labour; VAT-exempt lines (Schedule 1) carry none.
    const types = lineTypes(items);
    let exempt = await lineVatExempt(this.prisma, companyId, items);
    if (trade) {
      // Goods exported are zero-rated; services only when billed in foreign
      // currency (Finance Ordinance 2083) — an NPR export charges 13% on them.
      const ex = exportLineVat({ foreign, billDate: dateAd, lines: types.map((t, n) => ({ service: t === 'SERVICE', vatExempt: exempt[n] })), labour: laborCharges });
      if (isVat && !ex.isVat) throw new BadRequestException('An export is zero-rated — switch VAT off for it');
      isVat = ex.isVat;
      // On an export VAT bill, a zero-rated line carries no VAT, like an exempt one.
      if (ex.isVat) exempt = ex.noVat;
    }
    const hsCodes = await lineHsCodes(this.prisma, companyId, items);
    const computedItems = priced.map((i, n) => ({ ...i, vatExempt: exempt[n], lineType: types[n], hsCode: hsCodes[n] }));
    const { vatAmount, split } = billVat(computedItems.map((i) => ({ lineTotal: Number(i.lineTotal), vatExempt: i.vatExempt })), laborCharges, isVat);
    const totalAmount = Number((subtotal - discountTotal + laborCharges + vatAmount).toFixed(2));
    // A customer who keeps back TDS pays the total less the TDS.
    const tdsAmount = billTds({ totalAmount, vatAmount, tdsRate });
    const netReceivable = round2(totalAmount - tdsAmount);
    const receivedNow = payNowAmount(payNow, netReceivable); // refuses receiving more than the customer owes
    const dateBs = adToBs(dateAd);

    // ── Invoice number: typed by hand, or the next in the series ──────────────
    const manual = parseManualInvoiceNumber(dto.manualInvoiceNumber);
    if (manual && await this.prisma.salesOrder.findFirst({ where: { companyId, invoiceNumber: manual }, select: { id: true } })) {
      throw new BadRequestException(`Invoice number ${manual} is already used`);
    }
    const invoiceNumber = manual ?? await this.generateInvoiceNumber(companyId);

    // ── Create order + items in one transaction ────────────────────────────────
    const moves: (StockMove | null)[] = [];
    const order = await this.prisma.$transaction(async (tx) => {
      // Anyone who still owes us must be a tracked client; a fully paid
      // walk-in sale doesn't create one.
      const client = await resolveClientTx(tx, companyId, {
        id: rest.clientId, name: rest.clientName, contact: rest.clientContact, address: rest.clientAddress, panVat: rest.clientPanVat,
      }, receivedNow < netReceivable - 0.005);
      const taskId = dto.createJob
        ? await createBillJobTx(tx, companyId, {
            kind: 'SALE', number: invoiceNumber, partyType: 'CLIENT', partyId: client.id, partyName: client.name,
            partyContact: rest.clientContact, items: computedItems, totalAmount,
          })
        : rest.taskId;

      const created = await tx.salesOrder.create({
        data: {
          companyId,
          invoiceNumber,
          ...(trade ? {
            isExport: true, currency: trade.currency, exchangeRate: trade.exchangeRate, rateType: trade.rateType,
            priceTerms: trade.priceTerms, foreignTotal: conv ? conv.foreignTotal : null,
            exportCountry: trade.country, exportDeclarationNumber: trade.declarationNumber, exportDeclarationDate: trade.declarationDate,
          } : {}),
          dateAd,
          dateBs,
          isVat,
          laborCharges,
          discountTotal,
          subtotal,
          vatAmount,
          ...split,
          totalAmount,
          paidAmount: 0,
          tdsRate,
          tdsAmount,
          dueDate: dueDateFromTerms(dueDate, payNow.type, dateAd, useTerms ? client.paymentTerms : null, client.creditDays),
          status: 'PENDING',
          taskId,
          clientId: client.id,
          clientName: client.name,
          clientContact: rest.clientContact,
          clientAddress: rest.clientAddress,
          clientPanVat: rest.clientPanVat,
          paymentMethod: payNow.type === 'CREDIT' ? 'CREDIT' : payNow.paymentMethod,
          issuedBy: rest.issuedBy,
          notes: rest.notes,
          items: {
            create: computedItems,
          },
        },
        include: { items: true },
      });

      // ── Deduct stock ───────────────────────────────────────────────────────
      // Conditional decrement: two sales racing for the last units can't both
      // pass the earlier check and drive stock negative.
      for (const item of computedItems) {
        if (item.inventoryItemId) {
          moves.push(await moveStockTx(tx, companyId, {
            itemId: item.inventoryItemId, change: -item.quantity, label: item.description,
            reason: `Sale #${invoiceNumber} — ${client.name}`, date: dateAd,
          }));
        }
      }

      // Files attached to the bill: Memo → Sales Bills.
      await fileBillMemoTx(tx, companyId, 'sales', {
        id: created.id, number: invoiceNumber, partyName: created.clientName, partyContact: created.clientContact,
        amount: Number(created.totalAmount), dateAd, dateBs,
      }, attachmentUrls);

      // Export costs we paid to others (freight, insurance, fees…), each from cash or its bank.
      for (const c of trade?.charges ?? []) {
        const bankAccountId = c.paymentMethod === 'CASH' ? null : await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, c.bankAccountId, c.paymentMethod);
        await tx.tradeCharge.create({
          data: { companyId, salesOrderId: created.id, kind: c.kind, label: c.label, amount: c.amount, paymentMethod: c.paymentMethod, bankAccountId },
        });
      }

      // Ledger in the same transaction: a bill without its ledger entries (or
      // entries without a bill) can never be left behind.
      // DR Accounts Receivable / CR Sales, then (if received now) DR Cash|Bank / CR Accounts Receivable.
      await this.ledgerPosting.postSalesOrder(companyId, created.id, tx);
      if (payNow.type !== 'CREDIT' && receivedNow > 0) {
        await this.applyPaymentTx(tx, companyId, created.id, {
          amount: receivedNow, paymentMethod: payNow.paymentMethod, dateAd, referenceNumber: payNow.referenceNumber,
          bankAccountId: payNow.bankAccountId, chequeDate: payNow.chequeDate, attachments: payNowProof,
        });
      }
      if (inTx) await inTx(tx, created);

      return tx.salesOrder.findUniqueOrThrow({ where: { id: created.id }, include: { items: true, payments: true } });
    }, { timeout: 15000 });

    await notifyLowStock(this.notifications, companyId, moves);
    return order;
  }

  // Dashboard reminder: money clients still owe — overdue and due within a
  // week, with totals (see core/utils/bills-due.ts).
  async toCollect(companyId: string) {
    const bills = await this.prisma.salesOrder.findMany({
      where: { companyId, deletedAt: null, status: { in: ['PENDING', 'PARTIALLY_PAID'] } },
      select: { id: true, invoiceNumber: true, clientName: true, clientId: true, dueDate: true, totalAmount: true, paidAmount: true, tdsAmount: true, tdsWithheld: true, returnedAmount: true },
    });
    const today = nepalToday();
    const rows = withDue(bills, today).map((b) => ({
      id: b.id, invoiceNumber: b.invoiceNumber, clientName: b.clientName, clientId: b.clientId,
      dueDate: b.dueDate, due: b.due, daysLeft: b.daysLeft, daysOverdue: b.daysOverdue,
    }));
    return { today, ...bucketDue(rows) };
  }

  async recordPayment(dto: RecordPaymentInput) {
    const payment = { ...parseBillPayment(dto), attachments: billAttachmentUrls(dto.companyId, (dto as { attachments?: unknown }).attachments) };
    const order = await this.prisma.salesOrder.findFirst({
      where: { id: dto.salesOrderId, companyId: dto.companyId, deletedAt: null },
    });
    if (!order) throw new NotFoundException('Sales order not found');
    // Early, friendly check; the authoritative one is inside the transaction.
    if (!payment.fx) tdsForBillPayment(order, payment.amount);

    return this.prisma.$transaction((tx) => this.applyPaymentTx(tx, dto.companyId, order.id, payment));
  }

  // Adds a received payment to a bill: Paid goes up, the status follows the
  // money, and the ledger gets DR Cash (or Bank) / CR Accounts Receivable.
  // `amount` is the cash received; TDS the customer keeps back is on top of it
  // (shared tdsForPayment) — DR TDS Receivable, tax already paid for us.
  // Also used by Transactions (PartyPaymentService): one payment spread over
  // several bills shares a groupId and a single cheque, made by the caller.
  async applyPaymentTx(tx: Prisma.TransactionClient, companyId: string, salesOrderId: string, payment: BillPayment, opts: { groupId?: string; skipCheque?: boolean } = {}) {
    // Take the row lock first (held until this transaction ends), then work
    // out the TDS from what is really there — a racing payment waits.
    const bill = await tx.salesOrder.update({
      where: { id: salesOrderId },
      data: { updatedAt: new Date() },
      select: {
        totalAmount: true, vatAmount: true, tdsRate: true, paidAmount: true, tdsWithheld: true, returnedAmount: true, returnedVat: true, clientName: true, invoiceNumber: true,
        currency: true, exchangeRate: true, rateType: true,
      },
    });
    // Floating rate: the foreign amount clears its share at the bill's rate; the
    // money that came in (at today's rate) differs by the exchange gain / loss.
    let fx: ReturnType<typeof forexSettle> | null = null;
    if (payment.fx) {
      if (bill.rateType !== 'FLOATING' || !bill.currency || bill.currency === 'NPR') {
        throw new BadRequestException('This bill is not at a floating exchange rate — receive it in NPR');
      }
      fx = forexSettle(round2(netOfReturns(bill).totalAmount - Number(bill.paidAmount)), Number(bill.exchangeRate), payment.fx, bill.currency);
    }
    const { tds, settles } = tdsForBillPayment(bill, fx ? fx.settles : payment.amount);
    const paid = round2(Number(bill.paidAmount) + settles);
    await tx.salesOrder.update({
      where: { id: salesOrderId },
      data: { paidAmount: paid, tdsWithheld: { increment: tds }, status: billStatus(paid, netOfReturns(bill).totalAmount) },
    });

    // Which of the company's banks (the only one is picked when not chosen).
    // A customer's cheque gets its bank when it is deposited (Cheques page).
    const bankAccountId = payment.paymentMethod === 'CHEQUE' && !payment.bankAccountId
      ? null
      : await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, payment.bankAccountId, payment.paymentMethod);
    const p = await tx.payment.create({
      data: {
        companyId,
        salesOrderId,
        amount: fx ? fx.settles : payment.amount,
        tdsAmount: tds,
        ...(fx ? { foreignAmount: payment.fx!.foreignAmount, exchangeRate: payment.fx!.exchangeRate, forexDiff: fx.diff } : {}),
        paymentMethod: payment.paymentMethod,
        referenceNumber: payment.referenceNumber,
        bankAccountId,
        dateAd: payment.dateAd,
        dateBs: adToBs(payment.dateAd),
        notes: payment.notes,
        groupId: opts.groupId,
        ...(payment.attachments?.length ? { attachments: payment.attachments } : {}),
      },
    });
    // Proof given with a payment on this one bill: Memo → Supporting Documents.
    // (Transactions files its own, once for the whole payment.)
    if (!opts.groupId) {
      await filePaymentProofMemoTx(tx, companyId, 'sales', {
        billId: salesOrderId, billNumber: bill.invoiceNumber, partyName: bill.clientName,
        amount: Number(p.amount), dateAd: payment.dateAd, notes: payment.notes,
      }, payment.attachments ?? []);
    }

    // Paid by cheque: tracked until it clears (Cheques page); a bounce undoes this payment.
    if (payment.paymentMethod === 'CHEQUE' && !opts.skipCheque) {
      await recordPaymentChequeTx(tx, companyId, {
        paymentId: p.id, received: true, chequeNumber: payment.referenceNumber!, partyName: bill.clientName,
        amount: fx ? fx.cash : payment.amount, chequeDate: payment.chequeDate ?? payment.dateAd, issueDate: payment.dateAd, bankAccountId,
        referenceType: 'SALES_ORDER', referenceId: salesOrderId, billNumber: bill.invoiceNumber,
      });
    }
    await this.ledgerPosting.postPaymentReceived(companyId, p.id, tx);
    return p;
  }

  // Issued bills are locked (core/utils/bill-lock.ts): only the notes and
  // when the money is due can change. Totals, paidAmount and status come from
  // items and recorded payments and are never taken from the request.
  async update(id: string, companyId: string, data: any) {
    const order = await this.prisma.salesOrder.findFirst({ where: { id, companyId } });
    if (!order) throw new NotFoundException('Sales order not found');
    if (order.status === 'CANCELLED') throw new BadRequestException('This bill is cancelled');
    if (order.status === 'COMPLETED') throw new BadRequestException('Cannot edit a completed order');
    assertUnlockedEdit(order, data, LOCKED_SALE_FIELDS);

    const edit: Prisma.SalesOrderUpdateInput = {};
    if (data?.notes !== undefined) edit.notes = data.notes;
    if (data?.dueDate !== undefined) {
      edit.dueDate = parseDueDate(data.dueDate, order.dateAd);
      edit.dueReminder = null; // a new due date: reminders start over
    }
    return this.prisma.salesOrder.update({ where: { id }, data: edit });
  }

  // DELETE is gone: an issued bill is cancelled instead (VAT Act s.29).
  async remove(_id: string, _companyId: string): Promise<never> {
    throw new BadRequestException("Bills can't be deleted — cancel the bill instead (it stays on record, marked cancelled)");
  }

  // Cancel a bill nobody has paid yet (a paid one gets a credit note). It
  // stays on record: status CANCELLED, why / who / when. Stock comes back,
  // the ledger gets the exact opposite of its entries dated today, and a
  // quotation it was billed from is open again.
  async cancel(id: string, companyId: string, rawReason: unknown, userId?: string) {
    const reason = parseCancelReason(rawReason);
    const order = await this.prisma.salesOrder.findFirst({ where: { id, companyId }, include: { items: true } });
    if (!order) throw new NotFoundException('Sales order not found');
    if (order.status === 'CANCELLED') throw new BadRequestException('This bill is already cancelled');
    if (order.deletedAt) throw new NotFoundException('Sales order not found');
    if (['COMPLETED', 'PARTIALLY_PAID'].includes(order.status)) {
      throw new BadRequestException('This bill has payments — give a credit note for it instead');
    }
    if (await this.prisma.creditNote.count({ where: { companyId, salesOrderId: id, status: { notIn: ['CANCELLED', 'CLOSED'] } } })) {
      throw new BadRequestException('This bill has credit notes — cancel them first');
    }
    if (await this.prisma.payment.count({ where: { companyId, salesOrderId: id, voidedAt: null } })) {
      throw new BadRequestException('This bill has payments — give a credit note for it instead');
    }

    const now = new Date();
    const day = nepalDay(now);
    return this.prisma.$transaction(async (tx) => {
      // Claim it first: two cancels racing can't both run.
      const claimed = await tx.salesOrder.updateMany({
        where: { id, companyId, status: order.status, deletedAt: null },
        data: { status: 'CANCELLED', cancelledAt: now, cancelReason: reason, cancelledBy: userId ?? null, deletedAt: now },
      });
      if (!claimed.count) throw new BadRequestException('This bill changed meanwhile — reload and try again');
      await this.ledgerPosting.reverseAsOfTx(tx, companyId, 'SALES_ORDER', id, day, `Cancelled Sales Invoice #${order.invoiceNumber} — ${order.clientName}: ${reason}`);
      for (const item of order.items) {
        if (item.inventoryItemId) {
          await moveStockTx(tx, companyId, {
            itemId: item.inventoryItemId, change: Number(item.quantity), label: item.description,
            reason: `Sale #${order.invoiceNumber} cancelled — stock put back`, date: day,
          });
        }
      }
            // A bill made from a quotation: the quotation is open again, to bill anew.
      // (Older ones are found by the "Converted from Quotation #…" note.)
      const fromQuote = order.notes?.match(/^Converted from Quotation #(.+)$/)?.[1];
      const reopen = { companyId, status: 'CONVERTED' as const, OR: [{ salesOrderId: id }, ...(fromQuote ? [{ quotationNumber: fromQuote, salesOrderId: null }] : [])] };
      const reopened = await tx.quotation.findMany({ where: reopen, select: { id: true } });
      await tx.quotation.updateMany({ where: reopen, data: { status: 'ACTIVE', remark: 'QUOTED', salesOrderId: null } });
      await resyncQuotationMemosTx(tx, companyId, reopened.map((q) => q.id));
      return tx.salesOrder.findUniqueOrThrow({ where: { id }, include: { items: true, payments: true } });
    }, { timeout: 15000 });
  }

  // ─── Private helpers ──────────────────────────────────────────────────────────

  // INV/2083-84/0001 (JBL/2083-84/0001 with an abbreviation), restarting each fiscal year.
  // The next number in the series — skipping any already typed by hand on an
  // earlier bill, so the two never clash.
  private async generateInvoiceNumber(companyId: string): Promise<string> {
    for (let i = 0; i < 100; i++) {
      const n = await nextDocumentNumber(this.prisma, companyId, 'invoice');
      const number = `${n.abbreviation ?? 'INV'}/${n.fy}/${n.seq}`;
      if (!(await this.prisma.salesOrder.findFirst({ where: { companyId, invoiceNumber: number }, select: { id: true } }))) return number;
    }
    throw new BadRequestException('Could not find a free invoice number — type one by hand');
  }

  private async validateStock(companyId: string, items: OrderItem[]) {
    for (const item of items) {
      if (!item.inventoryItemId) continue;
      const inv = await this.prisma.inventoryItem.findFirst({
        where: { id: item.inventoryItemId, companyId },
      });
      if (!inv) throw new NotFoundException(`Inventory item ${item.inventoryItemId} not found`);
      if (Number(inv.quantity) < item.quantity) {
        throw new BadRequestException(
          `Insufficient stock for "${inv.itemName ?? inv.modelNo}". Available: ${inv.quantity}, Requested: ${item.quantity}`,
        );
      }
    }
  }

  private computeItems(items: OrderItem[]) {
    let subtotal = 0;
    let discountTotal = 0;

    const computedItems = items.map((item) => {
      const gross = Number((item.quantity * item.unitPrice).toFixed(2));
      const discountPercent = item.discountPercent ?? 0;
      const discountAmount = Number(((gross * discountPercent) / 100).toFixed(2));
      const lineTotal = Number((gross - discountAmount).toFixed(2));

      subtotal += gross;
      discountTotal += discountAmount;

      return {
        // '' from a form line that isn't a stock item means "no stock item".
        inventoryItemId: item.inventoryItemId || null,
        description: item.description,
        quantity: item.quantity,
        unit: item.unit,
        unitPrice: item.unitPrice,
        discountPercent,
        discountAmount,
        lineTotal,
      };
    });

    return { computedItems, subtotal: Number(subtotal.toFixed(2)), discountTotal: Number(discountTotal.toFixed(2)) };
  }
}

// A hand-typed invoice number: letters, digits and / - . # space; up to 40.
// Blank = use the series.
function parseManualInvoiceNumber(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw new BadRequestException('Invoice number must be text');
  const number = v.trim().replace(/\s+/g, ' ');
  if (!number) return null;
  if (number.length > 40) throw new BadRequestException('Invoice number can be at most 40 characters');
  if (!/^[A-Za-z0-9/\-.# ]+$/.test(number)) throw new BadRequestException('Invoice number can have letters, numbers and / - . # only');
  return number;
}
