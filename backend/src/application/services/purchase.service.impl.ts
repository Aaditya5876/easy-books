import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { assertTaskLink } from '../../../core/utils/task-link';
import { LedgerPostingService } from './ledger-posting.service';
import { NotificationServiceImpl } from './notification.service.impl';
import { moveStockTx, notifyLowStock, StockMove } from '../../../core/utils/stock-moves';
import { adToBs, billTds, netOfReturns } from '@easy-books/shared';
import { VAT_RATE } from '../../domain/vo';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import { Prisma } from '@prisma/client';
import { BillPayment, billStatus, parseBillPayment, parseDate, parsePayNow, payNowAmount, round2 } from '../../../core/utils/bill-payment';
import { parseCustoms, parseTdsRate, tdsForBillPayment } from '../../../core/utils/tax-input';
import { dueDateFromTerms, parseDueDate, parseOrderedBy, parseVendorBillNumber } from '../../../core/utils/bill-details';
import { bucketDue, nepalToday, withDue } from '../../../core/utils/bills-due';
import { resolveVendorTx } from '../../../core/utils/bill-party';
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

interface CreatePurchaseOrderInput {
  taskId?: string | null;
  companyId: string;
  vendorId?: string;
  vendorName: string;
  vendorContact?: string;
  vendorAddress?: string;
  vendorPanVat?: string;
  dateAd: string;
  isVat: boolean;
  laborCharges?: number;
  notes?: string;
  items: OrderItem[];
  attachments?: unknown; // [{ url }] from /api/v1/upload — see core/utils/bill-attachments.ts
  // Paid on the spot? Missing = udharo. See core/utils/bill-payment.ts (parsePayNow).
  payment?: unknown;
  // "Also create a workflow job" — a job filled from this bill, saved with it.
  createJob?: boolean;
  // TDS % kept back when this bill is paid (see core/utils/tax-input.ts).
  tdsRate?: unknown;
  // Import: { duty, vat, declarationNumber, paymentMethod } paid at customs.
  customs?: unknown;
  // When what is still owed is due; the vendor's own bill number; who ordered.
  dueDate?: unknown;
  vendorBillNumber?: unknown;
  orderedBy?: unknown;
  // A bill for a fixed asset (see FixedAssetServiceImpl): booked to Fixed Assets.
  isFixedAsset?: boolean;
}

interface RecordPaymentInput extends Record<string, unknown> {
  companyId: string;
  purchaseOrderId: string;
}

@Injectable()
export class PurchaseServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly notifications: NotificationServiceImpl,
  ) {}

  async findAll(companyId: string, filters?: { status?: string; vendorId?: string }) {
    return this.prisma.purchaseOrder.findMany({
      where: {
        companyId,
        deletedAt: null,
        ...(filters?.status ? { status: filters.status as any } : {}),
        ...(filters?.vendorId ? { vendorId: filters.vendorId } : {}),
      },
      include: { items: true, vendor: { select: { name: true, abbreviation: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  // Dashboard reminder: bills still to pay. Overdue (most overdue first),
  // due in the next 7 days (today included, soonest first), and totals incl.
  // bills due later or with no due date. "Due" is the cash still to pay, after
  // TDS still to keep back. Dates are compared as Nepal calendar days.
  async toPay(companyId: string) {
    const bills = await this.prisma.purchaseOrder.findMany({
      where: { companyId, deletedAt: null, status: { in: ['PENDING', 'PARTIALLY_PAID'] } },
      select: { id: true, orderNumber: true, vendorName: true, vendorId: true, vendorBillNumber: true, dueDate: true, totalAmount: true, paidAmount: true, tdsAmount: true, tdsWithheld: true, returnedAmount: true },
    });
    const today = nepalToday();
    const rows = withDue(bills, today).map((b) => ({
      id: b.id, orderNumber: b.orderNumber, vendorName: b.vendorName, vendorId: b.vendorId, vendorBillNumber: b.vendorBillNumber,
      dueDate: b.dueDate, due: b.due, daysLeft: b.daysLeft, daysOverdue: b.daysOverdue,
    }));
    return { today, ...bucketDue(rows) };
  }

  async findOne(id: string, companyId: string) {
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id, companyId },
      include: { items: true, payments: true, vendor: true },
    });
    if (!order) throw new NotFoundException('Purchase order not found');
    return order;
  }

  // `inTx` runs inside the same transaction once the bill is saved (a fixed
  // asset is created with its bill — all or nothing).
  async create(dto: CreatePurchaseOrderInput, inTx?: (tx: Prisma.TransactionClient, order: { id: string; totalAmount: unknown; vatAmount: unknown }) => Promise<unknown>) {
    const { companyId, items, isVat, laborCharges = 0, isFixedAsset, ...rest } = dto;

    if (!items || items.length === 0) throw new BadRequestException('Order must have at least one item');
    if (dto.createJob && rest.taskId) throw new BadRequestException('Link an existing job or create a new one — not both');
    const payNow = parsePayNow(dto.payment);
    const dateAd = parseDate(dto.dateAd, 'Bill date');
    const tdsRate = parseTdsRate(dto.tdsRate);
    const customs = parseCustoms(dto.customs);
    // Paid in full: nothing is owed, so there is no due date.
    const dueDate = payNow.type === 'FULL' ? null : parseDueDate(dto.dueDate, dateAd);
    const vendorBillNumber = parseVendorBillNumber(dto.vendorBillNumber);
    const orderedBy = parseOrderedBy(dto.orderedBy);
    await assertTaskLink(this.prisma, companyId, rest.taskId);
    const attachmentUrls = billAttachmentUrls(companyId, dto.attachments);

    const { computedItems, subtotal, discountTotal } = this.computeItems(items);

    // Item ids come straight from the request — confirm every referenced
    // inventory item actually belongs to this company before stock/price
    // gets mutated against it (mirrors sales.service.impl.ts's validateStock).
    const inventoryItemIds = [...new Set(computedItems.map(i => i.inventoryItemId).filter((v): v is string => !!v))];
    if (inventoryItemIds.length) {
      const owned = await this.prisma.inventoryItem.count({ where: { id: { in: inventoryItemIds }, companyId } });
      if (owned !== inventoryItemIds.length) throw new BadRequestException('One or more items do not belong to this company');
    }

    const vatAmount = isVat ? Number(((subtotal - discountTotal + laborCharges) * VAT_RATE).toFixed(2)) : 0;
    const totalAmount = Number((subtotal - discountTotal + laborCharges + vatAmount).toFixed(2));
    // TDS is kept back when paying: the vendor is owed the total less the TDS.
    const tdsAmount = billTds({ totalAmount, vatAmount, tdsRate });
    const paidNow = payNowAmount(payNow, round2(totalAmount - tdsAmount)); // refuses paying more than the vendor is owed
    const dateBs = adToBs(dateAd);

    const orderNumber = await this.generateOrderNumber(companyId);

    const moves: (StockMove | null)[] = [];
    const saved = await this.prisma.$transaction(async (tx) => {
      const vendor = await resolveVendorTx(tx, companyId, {
        id: rest.vendorId, name: rest.vendorName, contact: rest.vendorContact, address: rest.vendorAddress, panVat: rest.vendorPanVat,
      });
      const taskId = dto.createJob
        ? await createBillJobTx(tx, companyId, {
            kind: 'PURCHASE', number: orderNumber, partyType: 'VENDOR', partyId: vendor.id, partyName: vendor.name,
            partyContact: rest.vendorContact, items: computedItems, totalAmount,
          })
        : rest.taskId;

      const created = await tx.purchaseOrder.create({
        data: {
          companyId,
          orderNumber,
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
          dueDate: dueDateFromTerms(dueDate, payNow.type, dateAd, vendor.paymentTerms),
          vendorBillNumber,
          orderedBy,
          customsDuty: customs?.duty ?? 0,
          customsVat: customs?.vat ?? 0,
          customsDeclarationNumber: customs?.declarationNumber,
          customsPaymentMethod: customs?.paymentMethod,
          status: 'PENDING',
          taskId,
          vendorId: vendor.id,
          vendorName: vendor.name,
          isFixedAsset: !!isFixedAsset,
          vendorContact: rest.vendorContact,
          vendorAddress: rest.vendorAddress,
          vendorPanVat: rest.vendorPanVat,
          paymentMethod: payNow.type === 'CREDIT' ? 'CREDIT' : payNow.paymentMethod,
          notes: rest.notes,
          items: { create: computedItems },
        },
        include: { items: true },
      });

      // Increase stock + update last purchase price (logged on the item).
      for (const item of computedItems) {
        if (item.inventoryItemId) {
          moves.push(await moveStockTx(tx, companyId, {
            itemId: item.inventoryItemId, change: item.quantity, label: item.description,
            reason: `Purchase #${orderNumber} — ${vendor.name}`, date: dateAd, purchasePrice: item.unitPrice,
          }));
        }
      }

      if (attachmentUrls.length) {
        await tx.memoDocument.create({
          data: {
            companyId, category: 'purchase_bill', referenceId: created.id, dateAd, dateBs,
            title: `Purchase Bill - ${created.vendorName} - ${orderNumber}`,
            vendorName: created.vendorName, vendorContact: created.vendorContact,
            documentUrl: attachmentUrls[0], attachments: attachmentUrls,
          },
        });
      }

      // Ledger in the same transaction — all or nothing with the purchase:
      // DR Purchases / CR Accounts Payable, then (if paid now) DR Accounts Payable / CR Cash|Bank.
      await this.ledgerPosting.postPurchaseOrder(companyId, created.id, tx);
      if (payNow.type !== 'CREDIT' && paidNow > 0) {
        await this.applyPaymentTx(tx, companyId, created.id, {
          amount: paidNow, paymentMethod: payNow.paymentMethod, dateAd, referenceNumber: payNow.referenceNumber,
          bankAccountId: payNow.bankAccountId, chequeDate: payNow.chequeDate,
        });
      }

      if (inTx) await inTx(tx, created);

      return tx.purchaseOrder.findUniqueOrThrow({ where: { id: created.id }, include: { items: true, payments: true } });
    }, { timeout: 15000 });
    await notifyLowStock(this.notifications, companyId, moves);
    return saved;
  }

  async recordPayment(dto: RecordPaymentInput) {
    const payment = parseBillPayment(dto);
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id: dto.purchaseOrderId, companyId: dto.companyId, deletedAt: null },
    });
    if (!order) throw new NotFoundException('Purchase order not found');
    // Early, friendly check; the authoritative one is inside the transaction.
    tdsForBillPayment(order, payment.amount);

    return this.prisma.$transaction((tx) => this.applyPaymentTx(tx, dto.companyId, order.id, payment));
  }

  // Adds a payment to a bill: `amount` is the cash paid; TDS on the bill is
  // kept back on top of it (shared tdsForPayment). Paid goes up by both, the
  // status follows, and the ledger gets DR Accounts Payable / CR Cash (or
  // Bank) / CR TDS Payable.
  private async applyPaymentTx(tx: Prisma.TransactionClient, companyId: string, purchaseOrderId: string, payment: BillPayment) {
    // Take the row lock first (held until this transaction ends), then work
    // out the TDS from what is really there — a racing payment waits.
    const bill = await tx.purchaseOrder.update({
      where: { id: purchaseOrderId },
      data: { updatedAt: new Date() },
      select: { totalAmount: true, vatAmount: true, tdsRate: true, paidAmount: true, tdsWithheld: true, returnedAmount: true, returnedVat: true, vendorName: true, orderNumber: true },
    });
    const { tds, settles } = tdsForBillPayment(bill, payment.amount);
    const paid = round2(Number(bill.paidAmount) + settles);
    await tx.purchaseOrder.update({
      where: { id: purchaseOrderId },
      data: { paidAmount: paid, tdsWithheld: { increment: tds }, status: billStatus(paid, netOfReturns(bill).totalAmount) },
    });

    // Which of the company's banks (the only one is picked when not chosen).
    const bankAccountId = await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, payment.bankAccountId, payment.paymentMethod);
    const p = await tx.payment.create({
      data: {
        companyId,
        purchaseOrderId,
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
        paymentId: p.id, received: false, chequeNumber: payment.referenceNumber!, partyName: bill.vendorName,
        amount: payment.amount, chequeDate: payment.chequeDate ?? payment.dateAd, issueDate: payment.dateAd, bankAccountId,
        referenceType: 'PURCHASE_ORDER', referenceId: purchaseOrderId, billNumber: bill.orderNumber,
      });
    }
    await this.ledgerPosting.postPaymentMade(companyId, p.id, tx);
    return p;
  }

  async update(id: string, companyId: string, data: any) {
    const order = await this.prisma.purchaseOrder.findFirst({ where: { id, companyId } });
    if (!order) throw new NotFoundException('Purchase order not found');
    if (order.status === 'COMPLETED') throw new BadRequestException('Cannot edit a completed order');

    // Only descriptive fields are editable: totals, paidAmount and status are
    // derived from items and recorded payments, never taken from the request.
    const edit: any = {};
    for (const k of ['vendorName', 'vendorContact', 'vendorAddress', 'vendorPanVat', 'notes']) {
      if (data?.[k] !== undefined) edit[k] = data[k];
    }
    if (data?.vendorId !== undefined) {
      if (data.vendorId) {
        const vendor = await this.prisma.vendor.findFirst({ where: { id: data.vendorId, companyId, deletedAt: null }, select: { id: true } });
        if (!vendor) throw new BadRequestException('Vendor not found in this company');
      }
      edit.vendorId = data.vendorId || null;
    }
    if (data?.dateAd) {
      edit.dateAd = new Date(data.dateAd);
      edit.dateBs = adToBs(edit.dateAd);
    }
    if (data?.dueDate !== undefined) {
      edit.dueDate = parseDueDate(data.dueDate, edit.dateAd ?? order.dateAd);
      edit.dueReminder = null; // a new due date: reminders start over
    }
    if (data?.vendorBillNumber !== undefined) edit.vendorBillNumber = parseVendorBillNumber(data.vendorBillNumber);
    if (data?.orderedBy !== undefined) edit.orderedBy = parseOrderedBy(data.orderedBy);
    // The bill's ledger entries follow its date and party name (money can't
    // change here, so nothing else in the ledger needs to). Payments keep
    // their own dates.
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.purchaseOrder.update({ where: { id }, data: edit });
      if (edit.dateAd) {
        await tx.ledgerEntry.updateMany({
          where: { companyId, referenceType: 'PURCHASE_ORDER', referenceId: id },
          data: { dateAd: edit.dateAd, dateBs: edit.dateBs },
        });
      }
      if (edit.vendorName !== undefined && edit.vendorName !== order.vendorName) {
        await tx.ledgerEntry.updateMany({
          where: { companyId, referenceType: 'PURCHASE_ORDER', referenceId: id, description: `Purchase #${order.orderNumber} — ${order.vendorName}` },
          data: { description: `Purchase #${order.orderNumber} — ${updated.vendorName}` },
        });
      }
      return updated;
    });
  }

  async remove(id: string, companyId: string) {
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id, companyId, deletedAt: null },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('Purchase order not found');
    if (order.isFixedAsset) throw new BadRequestException('This bill is for a fixed asset — delete it from Fixed Assets');
    if (['COMPLETED', 'PARTIALLY_PAID'].includes(order.status)) {
      throw new BadRequestException('Cannot delete an order that has payments recorded');
    }
    if (await this.prisma.debitNote.count({ where: { companyId, purchaseOrderId: id, status: { not: 'CANCELLED' } } })) {
      throw new BadRequestException('This bill has debit notes — cancel them first');
    }

    // Reverse stock, take its ledger entries back out, and soft-delete.
    // Stock already sold can't be taken back out: the delete is refused.
    const moves: (StockMove | null)[] = [];
    await this.prisma.$transaction(async (tx) => {
      await this.ledgerPosting.reverseEntriesTx(tx, companyId, 'PURCHASE_ORDER', id);
      for (const item of order.items) {
        if (item.inventoryItemId) {
          moves.push(await moveStockTx(tx, companyId, {
            itemId: item.inventoryItemId, change: -Number(item.quantity), label: item.description,
            reason: `Purchase #${order.orderNumber} deleted`,
          }));
        }
      }
      await tx.purchaseOrder.update({ where: { id }, data: { deletedAt: new Date() } });
    });
    await notifyLowStock(this.notifications, companyId, moves);
  }

  private async generateOrderNumber(companyId: string): Promise<string> {
    const todayBsStr = adToBs(new Date());
    const bsYear = parseInt(todayBsStr.split('-')[0]);
    const bsMonth = parseInt(todayBsStr.split('-')[1]);
    const fyStart = bsMonth >= 4 ? bsYear : bsYear - 1;
    const currentFiscalYear = `${fyStart}-${String(fyStart + 1).slice(-2)}`;

    const updated = await (this.prisma.$transaction as any)(async (tx: any) => {
      const company = await tx.company.findUnique({
        where: { id: companyId },
        select: { abbreviation: true, purchaseSequence: true, sequenceFiscalYear: true },
      });
      if (!company) throw new BadRequestException('Company not found');
      const needsReset = company.sequenceFiscalYear !== currentFiscalYear;
      return tx.company.update({
        where: { id: companyId },
        data: {
          purchaseSequence: needsReset ? 1 : { increment: 1 },
          sequenceFiscalYear: currentFiscalYear,
        },
        select: { abbreviation: true, purchaseSequence: true },
      });
    }, { isolationLevel: 'Serializable' });

    // JBL/PO/2083-84/0001, or PO/2083-84/0001 when the company has no
    // abbreviation (it used to come out as PO/PO/…).
    const abbr = updated.abbreviation?.trim().toUpperCase();
    const seq = String(updated.purchaseSequence).padStart(4, '0');

    return `${abbr ? `${abbr}/` : ''}PO/${currentFiscalYear}/${seq}`;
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
