import { assertPlanModule } from '../../../core/utils/plan-access';
import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { assertTaskLink } from '../../../core/utils/task-link';
import { LedgerPostingService } from './ledger-posting.service';
import { nextDocumentNumber } from '../../../core/utils/doc-number';
import { NotificationServiceImpl } from './notification.service.impl';
import { moveStockTx, notifyLowStock, StockMove } from '../../../core/utils/stock-moves';
import { printDesignOf, adToBs, billTds, netOfReturns } from '@easy-books/shared';
import { VAT_RATE } from '../../domain/vo';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import { BillPayment, billStatus, parseBillPayment, parseDate, parsePayNow, payNowAmount, round2 } from '../../../core/utils/bill-payment';
import { parseTdsRate, tdsForBillPayment } from '../../../core/utils/tax-input';
import { dueDateFromTerms, parseDueDate } from '../../../core/utils/bill-details';
import { bucketDue, nepalToday, withDue } from '../../../core/utils/bills-due';
import { resolveClientTx } from '../../../core/utils/bill-party';
import { createBillJobTx } from '../../../core/utils/task-number';
import { recordPaymentChequeTx } from '../../../core/utils/cheques';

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
  ) {}

  async findAll(companyId: string, filters?: { status?: string; clientId?: string }) {
    return this.prisma.salesOrder.findMany({
      where: {
        companyId,
        deletedAt: null,
        ...(filters?.status ? { status: filters.status as any } : {}),
        ...(filters?.clientId ? { clientId: filters.clientId } : {}),
      },
      include: { items: true, client: { select: { name: true, abbreviation: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string, companyId: string) {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id, companyId },
      include: { items: true, payments: { include: { cheque: { select: { status: true } } } }, client: true },
    });
    if (!order) throw new NotFoundException('Sales order not found');
    return order;
  }

  // A saved bill as the customer's copy: the bill, what is paid / returned,
  // the company's letterhead and its print design (Templates page).
  async printable(id: string, companyId: string) {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id, companyId, deletedAt: null },
      include: { items: { orderBy: { id: 'asc' } }, payments: { where: { voidedAt: null }, select: { amount: true } } },
    });
    if (!order) throw new NotFoundException('Sales order not found');
    const company = await this.prisma.company.findUnique({
      where: { id: order.companyId },
      select: { name: true, address: true, phone: true, email: true, panVat: true, logoUrl: true, isVatRegistered: true, printDesign: true },
    });
    const { printDesign, ...letterhead } = company ?? ({} as any);
    const { payments, ...bill } = order;
    return { ...bill, company: letterhead, design: printDesignOf(printDesign) };
  }

  // `inTx` runs inside the bill's own transaction, after the ledger posting —
  // callers that must change something together with the bill (closing a
  // Space) do it there, so both happen or neither does.
  async create(dto: CreateSalesOrderInput, inTx?: (tx: Prisma.TransactionClient, order: { id: string; totalAmount: unknown }) => Promise<void>) {
    const { companyId, items, isVat, laborCharges = 0, ...rest } = dto;

    if (!items || items.length === 0) throw new BadRequestException('Order must have at least one item');
    if (dto.createJob && rest.taskId) throw new BadRequestException('Link an existing job or create a new one — not both');
    if (dto.createJob || rest.taskId) await assertPlanModule(this.prisma, companyId, 'WORKFLOW', 'Workflow');
    const payNow = parsePayNow(dto.payment);
    const dateAd = parseDate(dto.dateAd, 'Bill date');
    const tdsRate = parseTdsRate(dto.tdsRate);
    // Received in full: nothing is owed, so there is no due date.
    const dueDate = payNow.type === 'FULL' ? null : parseDueDate(dto.dueDate, dateAd);
    await assertTaskLink(this.prisma, companyId, rest.taskId);

    // ── Validate stock availability ────────────────────────────────────────────
    await this.validateStock(companyId, items);
    const attachmentUrls = billAttachmentUrls(companyId, dto.attachments);

    // ── Calculate totals ──────────────────────────────────────────────────────
    const { computedItems, subtotal, discountTotal } = this.computeItems(items);
    const vatAmount = isVat ? Number(((subtotal - discountTotal + laborCharges) * VAT_RATE).toFixed(2)) : 0;
    const totalAmount = Number((subtotal - discountTotal + laborCharges + vatAmount).toFixed(2));
    // A customer who keeps back TDS pays the total less the TDS.
    const tdsAmount = billTds({ totalAmount, vatAmount, tdsRate });
    const netReceivable = round2(totalAmount - tdsAmount);
    const receivedNow = payNowAmount(payNow, netReceivable); // refuses receiving more than the customer owes
    const dateBs = adToBs(dateAd);

    // ── Generate invoice number ────────────────────────────────────────────────
    const invoiceNumber = await this.generateInvoiceNumber(companyId);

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
          dateAd,
          dateBs,
          isVat,
          laborCharges,
          discountTotal,
          subtotal,
          vatAmount,
          totalAmount,
          paidAmount: 0,
          tdsRate,
          tdsAmount,
          dueDate: dueDateFromTerms(dueDate, payNow.type, dateAd, client.paymentTerms),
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

      if (attachmentUrls.length) {
        await tx.memoDocument.create({
          data: {
            companyId, category: 'sales_bill', referenceId: created.id, dateAd, dateBs,
            title: `Sales Bill - ${created.clientName} - ${invoiceNumber}`,
            clientName: created.clientName, clientContact: created.clientContact, clientAddress: created.clientAddress,
            documentUrl: attachmentUrls[0], attachments: attachmentUrls,
          },
        });
      }

      // Ledger in the same transaction: a bill without its ledger entries (or
      // entries without a bill) can never be left behind.
      // DR Accounts Receivable / CR Sales, then (if received now) DR Cash|Bank / CR Accounts Receivable.
      await this.ledgerPosting.postSalesOrder(companyId, created.id, tx);
      if (payNow.type !== 'CREDIT' && receivedNow > 0) {
        await this.applyPaymentTx(tx, companyId, created.id, {
          amount: receivedNow, paymentMethod: payNow.paymentMethod, dateAd, referenceNumber: payNow.referenceNumber,
          bankAccountId: payNow.bankAccountId, chequeDate: payNow.chequeDate,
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
    const payment = parseBillPayment(dto);
    const order = await this.prisma.salesOrder.findFirst({
      where: { id: dto.salesOrderId, companyId: dto.companyId, deletedAt: null },
    });
    if (!order) throw new NotFoundException('Sales order not found');
    // Early, friendly check; the authoritative one is inside the transaction.
    tdsForBillPayment(order, payment.amount);

    return this.prisma.$transaction((tx) => this.applyPaymentTx(tx, dto.companyId, order.id, payment));
  }

  // Adds a received payment to a bill: Paid goes up, the status follows the
  // money, and the ledger gets DR Cash (or Bank) / CR Accounts Receivable.
  // `amount` is the cash received; TDS the customer keeps back is on top of it
  // (shared tdsForPayment) — DR TDS Receivable, tax already paid for us.
  private async applyPaymentTx(tx: Prisma.TransactionClient, companyId: string, salesOrderId: string, payment: BillPayment) {
    // Take the row lock first (held until this transaction ends), then work
    // out the TDS from what is really there — a racing payment waits.
    const bill = await tx.salesOrder.update({
      where: { id: salesOrderId },
      data: { updatedAt: new Date() },
      select: { totalAmount: true, vatAmount: true, tdsRate: true, paidAmount: true, tdsWithheld: true, returnedAmount: true, returnedVat: true, clientName: true, invoiceNumber: true },
    });
    const { tds, settles } = tdsForBillPayment(bill, payment.amount);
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
        amount: payment.amount,
        tdsAmount: tds,
        paymentMethod: payment.paymentMethod,
        referenceNumber: payment.referenceNumber,
        bankAccountId,
        dateAd: payment.dateAd,
        dateBs: adToBs(payment.dateAd),
        notes: payment.notes,
      },
    });

    // Paid by cheque: tracked until it clears (Cheques page); a bounce undoes this payment.
    if (payment.paymentMethod === 'CHEQUE') {
      await recordPaymentChequeTx(tx, companyId, {
        paymentId: p.id, received: true, chequeNumber: payment.referenceNumber!, partyName: bill.clientName,
        amount: payment.amount, chequeDate: payment.chequeDate ?? payment.dateAd, issueDate: payment.dateAd, bankAccountId,
        referenceType: 'SALES_ORDER', referenceId: salesOrderId, billNumber: bill.invoiceNumber,
      });
    }
    await this.ledgerPosting.postPaymentReceived(companyId, p.id, tx);
    return p;
  }

  async update(id: string, companyId: string, data: any) {
    const order = await this.prisma.salesOrder.findFirst({ where: { id, companyId } });
    if (!order) throw new NotFoundException('Sales order not found');
    if (order.status === 'COMPLETED') throw new BadRequestException('Cannot edit a completed order');

    // Only descriptive fields are editable: totals, paidAmount and status are
    // derived from items and recorded payments, never taken from the request.
    const edit: any = {};
    for (const k of ['clientName', 'clientContact', 'clientAddress', 'clientPanVat', 'notes']) {
      if (data?.[k] !== undefined) edit[k] = data[k];
    }
    if (data?.clientId !== undefined) {
      if (data.clientId) {
        const client = await this.prisma.client.findFirst({ where: { id: data.clientId, companyId, deletedAt: null }, select: { id: true } });
        if (!client) throw new BadRequestException('Client not found in this company');
      }
      edit.clientId = data.clientId || null;
    }
    if (data?.dateAd) {
      edit.dateAd = new Date(data.dateAd);
      edit.dateBs = adToBs(edit.dateAd);
    }
    if (data?.dueDate !== undefined) {
      edit.dueDate = parseDueDate(data.dueDate, edit.dateAd ?? order.dateAd);
      edit.dueReminder = null; // a new due date: reminders start over
    }
    // The bill's ledger entries follow its date and party name (money can't
    // change here, so nothing else in the ledger needs to). Payments keep
    // their own dates.
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.salesOrder.update({ where: { id }, data: edit });
      if (edit.dateAd) {
        await tx.ledgerEntry.updateMany({
          where: { companyId, referenceType: 'SALES_ORDER', referenceId: id },
          data: { dateAd: edit.dateAd, dateBs: edit.dateBs },
        });
      }
      if (edit.clientName !== undefined && edit.clientName !== order.clientName) {
        await tx.ledgerEntry.updateMany({
          where: { companyId, referenceType: 'SALES_ORDER', referenceId: id, description: `Sales Invoice #${order.invoiceNumber} — ${order.clientName}` },
          data: { description: `Sales Invoice #${order.invoiceNumber} — ${updated.clientName}` },
        });
      }
      return updated;
    });
  }

  async remove(id: string, companyId: string) {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id, companyId, deletedAt: null },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('Sales order not found');
    if (['COMPLETED', 'PARTIALLY_PAID'].includes(order.status)) {
      throw new BadRequestException('Cannot delete an order that has payments recorded');
    }
    if (await this.prisma.creditNote.count({ where: { companyId, salesOrderId: id, status: { not: 'CANCELLED' } } })) {
      throw new BadRequestException('This bill has credit notes — cancel them first');
    }

    // Restore stock, take its ledger entries back out, and soft-delete
    await this.prisma.$transaction(async (tx) => {
      await this.ledgerPosting.reverseEntriesTx(tx, companyId, 'SALES_ORDER', id);
      for (const item of order.items) {
        if (item.inventoryItemId) {
          await moveStockTx(tx, companyId, {
            itemId: item.inventoryItemId, change: Number(item.quantity), label: item.description,
            reason: `Sale #${order.invoiceNumber} deleted — stock put back`,
          });
        }
      }
      await tx.salesOrder.update({ where: { id }, data: { deletedAt: new Date() } });
      // A bill made from a quotation: the quotation is open again, to bill anew.
      // (Older ones are found by the "Converted from Quotation #…" note.)
      const fromQuote = order.notes?.match(/^Converted from Quotation #(.+)$/)?.[1];
      await tx.quotation.updateMany({
        where: { companyId, status: 'CONVERTED', OR: [{ salesOrderId: id }, ...(fromQuote ? [{ quotationNumber: fromQuote, salesOrderId: null }] : [])] },
        data: { status: 'ACTIVE', remark: 'QUOTED', salesOrderId: null },
      });
    });
  }

  // ─── Private helpers ──────────────────────────────────────────────────────────

  // INV/2083-84/0001 (JBL/2083-84/0001 with an abbreviation), restarting each fiscal year.
  private async generateInvoiceNumber(companyId: string): Promise<string> {
    const n = await nextDocumentNumber(this.prisma, companyId, 'invoice');
    return `${n.abbreviation ?? 'INV'}/${n.fy}/${n.seq}`;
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
