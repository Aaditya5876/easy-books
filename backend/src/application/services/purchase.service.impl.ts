import { assertPlanModule } from '../../../core/utils/plan-access';
import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { assertCompanyHas, companyHas } from '../../../core/utils/plan-features';
import { assertTaskLink } from '../../../core/utils/task-link';
import { LedgerPostingService } from './ledger-posting.service';
import { nextDocumentNumber } from '../../../core/utils/doc-number';
import { NotificationServiceImpl } from './notification.service.impl';
import { moveStockTx, notifyLowStock, StockMove } from '../../../core/utils/stock-moves';
import { adToBs, billTds, bsFiscalYearOfAd, netOfReturns, vatCreditDaysLeft, vatCreditDeadline } from '@easy-books/shared';
import { billVat, lineVatExempt } from '../../../core/utils/line-vat';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import { billFilesById, fileBillMemoTx, filePaymentProofMemoTx } from '../../../core/utils/memo-filing';
import { Prisma } from '@prisma/client';
import { BillPayment, billStatus, parseBillPayment, parseDate, parsePayNow, payNowAmount, round2 } from '../../../core/utils/bill-payment';
import { parseCustoms, parseTdsRate, tdsForBillPayment } from '../../../core/utils/tax-input';
import { dueDateFromTerms, parseDueDate, parseOrderedBy, parseVendorBillNumber } from '../../../core/utils/bill-details';
import { bucketDue, nepalDay, nepalToday, withDue } from '../../../core/utils/bills-due';
import { addDay, BILL_SELECT, dueNow, OPEN_TO_RULE, vatLeft } from '../../../core/utils/vat-credit-rule';
import { assertUnlockedEdit, FILL_ONCE_PURCHASE_FIELDS, LOCKED_PURCHASE_FIELDS, parseCancelReason } from '../../../core/utils/bill-lock';
import { resolveVendorTx } from '../../../core/utils/bill-party';
import { createBillJobTx } from '../../../core/utils/task-number';
import { recordPaymentChequeTx } from '../../../core/utils/cheques';
import { forexSettle, landedUnitCosts, parseTrade, toNprItems } from '../../../core/utils/trade';

interface OrderItem {
  inventoryItemId?: string;
  description: string;
  quantity: number;
  unit?: string;
  unitPrice: number;
  discountPercent?: number;
  // Optional: the stock item's selling price (set / updated with the purchase).
  sellingPrice?: unknown;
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
  // Import (CIF / landed cost): { currency, exchangeRate, rateType, priceTerms,
  // charges: [{ kind, label, amount, paymentMethod, bankAccountId }] } — see core/utils/trade.ts.
  // Item prices are then in that currency.
  trade?: unknown;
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

  // Each bill with `billFiles`: the vendor's bill filed in Memo (📎 on the list).
  async findAll(companyId: string, filters?: { status?: string; vendorId?: string }) {
    const bills = await this.prisma.purchaseOrder.findMany({
      where: {
        companyId,
        // Live bills, and cancelled ones (kept on record, shown marked).
        OR: [{ deletedAt: null }, { status: 'CANCELLED' }],
        ...(filters?.status ? { status: filters.status as any } : {}),
        ...(filters?.vendorId ? { vendorId: filters.vendorId } : {}),
      },
      include: { items: true, vendor: { select: { name: true, abbreviation: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const files = await billFilesById(this.prisma, companyId, 'purchase', bills.map((b) => b.id));
    return bills.map((b) => ({ ...b, billFiles: files.get(b.id) ?? [] }));
  }

  // Dashboard reminder: bills still to pay. Overdue (most overdue first),
  // due in the next 7 days (today included, soonest first), and totals incl.
  // bills due later or with no due date. "Due" is the cash still to pay, after
  // TDS still to keep back. Dates are compared as Nepal calendar days.
  // 180-day VAT rule (VAT Act s.17(9)), for the Dashboard: unpaid VAT bills
  // within 30 days of their claim deadline (or past it, waiting for tonight's
  // reversal), soonest first, and the credit already lost this fiscal year.
  async vatCreditAtRisk(companyId: string, today = nepalToday()) {
    const todayDate = new Date(`${today}T00:00:00Z`);
    const [open, reversed] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where: { companyId, ...OPEN_TO_RULE, vatCreditDeadline: { lte: addDay(todayDate, 30) } },
        select: BILL_SELECT,
        orderBy: { vatCreditDeadline: 'asc' },
      }),
      this.prisma.purchaseOrder.findMany({
        where: { companyId, vatCreditReversedAt: { not: null }, vatCreditDeadline: { gte: addDay(todayDate, -400) } },
        select: { vatCreditDeadline: true, vatCreditReversedAmount: true },
      }),
    ]);
    const atRisk = open
      .filter((b) => dueNow(b) > 0.005 && vatLeft(b) > 0)
      .map((b) => ({
        id: b.id, orderNumber: b.orderNumber, vendorId: b.vendorId, vendorName: b.vendorName,
        deadline: b.vatCreditDeadline!.toISOString().slice(0, 10),
        daysLeft: vatCreditDaysLeft(b.vatCreditDeadline!, today),
        vat: vatLeft(b), due: dueNow(b),
      }));
    const fy = bsFiscalYearOfAd(todayDate);
    const lost = reversed.filter((b) => bsFiscalYearOfAd(addDay(b.vatCreditDeadline!)) === fy);
    return {
      atRisk: atRisk.slice(0, 20),
      totals: {
        atRiskCount: atRisk.length,
        atRiskVat: round2(atRisk.reduce((t, b) => t + b.vat, 0)),
        lostCount: lost.length,
        lostVat: round2(lost.reduce((t, b) => t + Number(b.vatCreditReversedAmount), 0)),
        fiscalYear: fy,
      },
    };
  }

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
      include: { items: true, payments: { include: { cheque: { select: { status: true } } } }, vendor: true, tradeCharges: { orderBy: { createdAt: 'asc' } } },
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
    if (dto.createJob || rest.taskId) await assertPlanModule(this.prisma, companyId, 'WORKFLOW', 'Workflow');
    const payNow = parsePayNow(dto.payment);
    // Proof of the money paid now (QR screenshot, cheque photo…), kept on the payment.
    const payNowProof = billAttachmentUrls(companyId, (dto.payment as { attachments?: unknown } | undefined)?.attachments);
    const dateAd = parseDate(dto.dateAd, 'Bill date');
    const tdsRate = parseTdsRate(dto.tdsRate);
    const customs = parseCustoms(dto.customs);
    const trade = parseTrade(dto.trade, 'IMPORT');
    // Foreign-currency (import/export) bills are a Premium feature.
    if (trade || customs) await assertCompanyHas(this.prisma, companyId, 'FEATURE_IMPORT_EXPORT');
    // Party payment terms set the due date only when the plan has them.
    const useTerms = await companyHas(this.prisma, companyId, 'FEATURE_PARTY_TERMS');
    const foreign = !!trade && trade.currency !== 'NPR';
    if (trade) {
      if (isFixedAsset) throw new BadRequestException('Import details are not used on a fixed-asset bill');
      // A foreign supplier charges no Nepal VAT (it is paid at customs) and no TDS is kept back on imported goods.
      if (isVat) throw new BadRequestException('An import bill has no VAT from the supplier — enter the VAT paid at customs instead');
      if (tdsRate > 0) throw new BadRequestException('No TDS is kept back on an import bill');
      if (foreign && laborCharges > 0) throw new BadRequestException('Put extra costs of an import under the import costs (freight, fees…)');
    }
    // Paid in full: nothing is owed, so there is no due date.
    const dueDate = payNow.type === 'FULL' ? null : parseDueDate(dto.dueDate, dateAd);
    const vendorBillNumber = parseVendorBillNumber(dto.vendorBillNumber);
    const orderedBy = parseOrderedBy(dto.orderedBy);
    await assertTaskLink(this.prisma, companyId, rest.taskId);
    const attachmentUrls = billAttachmentUrls(companyId, dto.attachments);

    // Selling prices typed on the lines (for their stock items); blank = leave as it is.
    const sellingPrices = items.map((i) => {
      const raw = i.sellingPrice;
      if (raw === undefined || raw === null || raw === '' || raw === 0 || raw === '0') return null;
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
      if (!Number.isFinite(n) || n < 0) throw new BadRequestException(`Selling price of ${i.description || 'an item'} must be 0 or more`);
      return round2(n);
    });

    // Import priced in a foreign currency: lines converted to NPR at the bill's rate.
    const local = this.computeItems(items);
    const conv = foreign ? toNprItems(local.computedItems, trade!.exchangeRate) : null;
    const { subtotal, discountTotal } = conv ?? local;
    // Landed cost: customs duty + freight, insurance, fees… shared over the lines by value.
    const extra = trade ? round2((customs?.duty ?? 0) + trade.charges.reduce((s, c) => s + c.amount, 0)) : 0;
    const nprItems: (ReturnType<PurchaseServiceImpl['computeItems']>['computedItems'][number] & { foreignUnitPrice?: number })[] = conv ? conv.items : local.computedItems;
    const landed = trade ? landedUnitCosts(nprItems, extra) : [];
    // VAT-exempt lines (Schedule 1): the line's choice, else the stock item's.
    const exempt = await lineVatExempt(this.prisma, companyId, items);
    const computedItems = nprItems.map((i, n) => ({ ...i, vatExempt: exempt[n], ...(trade ? { landedUnitCost: landed[n] } : {}) }));

    // Item ids come straight from the request — confirm every referenced
    // inventory item actually belongs to this company before stock/price
    // gets mutated against it (mirrors sales.service.impl.ts's validateStock).
    const inventoryItemIds = [...new Set(computedItems.map(i => i.inventoryItemId).filter((v): v is string => !!v))];
    if (inventoryItemIds.length) {
      const owned = await this.prisma.inventoryItem.count({ where: { id: { in: inventoryItemIds }, companyId } });
      if (owned !== inventoryItemIds.length) throw new BadRequestException('One or more items do not belong to this company');
    }

    const { vatAmount, split } = billVat(computedItems.map((i) => ({ lineTotal: Number(i.lineTotal), vatExempt: i.vatExempt })), laborCharges, isVat);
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

      // Customs paid from a bank: the bank it really left (not a generic "Bank").
      const customsBankAccountId = customs && customs.paymentMethod !== 'CASH'
        ? await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, customs.bankAccountId, customs.paymentMethod)
        : null;
      const created = await tx.purchaseOrder.create({
        data: {
          companyId,
          orderNumber,
          ...(trade ? {
            isImport: true, currency: trade.currency, exchangeRate: trade.exchangeRate, rateType: trade.rateType,
            priceTerms: trade.priceTerms, foreignTotal: conv ? conv.foreignTotal : null,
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
          dueDate: dueDateFromTerms(dueDate, payNow.type, dateAd, useTerms ? vendor.paymentTerms : null, vendor.creditDays),
          // 180-day VAT claim deadline (customs VAT is paid to Customs, not
          // a supplier, so only the supplier's VAT counts). The vendor's
          // written credit agreement applies whatever the plan.
          vatCreditDeadline: vatCreditDeadline({
            billDate: dateAd, vatAmount,
            agreement: { date: vendor.creditAgreementDate, paymentTerms: vendor.paymentTerms, creditDays: vendor.creditDays },
          }),
          vendorBillNumber,
          orderedBy,
          customsDuty: customs?.duty ?? 0,
          customsVat: customs?.vat ?? 0,
          customsDeclarationNumber: customs?.declarationNumber,
          customsPaymentMethod: customs?.paymentMethod,
          customsBankAccountId,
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

      // Import costs paid to others (freight, insurance, fees…), each from cash or its bank.
      for (const c of trade?.charges ?? []) {
        const bankAccountId = c.paymentMethod === 'CASH' ? null : await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, c.bankAccountId, c.paymentMethod);
        await tx.tradeCharge.create({
          data: { companyId, purchaseOrderId: created.id, kind: c.kind, label: c.label, amount: c.amount, paymentMethod: c.paymentMethod, bankAccountId },
        });
      }

      // Increase stock + update last purchase price (logged on the item). An
      // import's price is its landed cost (duty, freight… included).
      for (const [n, item] of computedItems.entries()) {
        if (item.inventoryItemId) {
          moves.push(await moveStockTx(tx, companyId, {
            itemId: item.inventoryItemId, change: item.quantity, label: item.description,
            reason: `Purchase #${orderNumber} — ${vendor.name}`, date: dateAd, purchasePrice: item.landedUnitCost ?? item.unitPrice,
          }));
          // A selling price typed on the line becomes the item's selling price.
          if (sellingPrices[n] !== null) {
            await tx.inventoryItem.update({ where: { id: item.inventoryItemId }, data: { unitSellingPrice: sellingPrices[n]! } });
          }
        }
      }

      // The vendor's bill: Memo → Purchase Bills (a fixed asset's bill says which asset).
      await fileBillMemoTx(tx, companyId, 'purchase', {
        id: created.id, number: orderNumber, partyName: created.vendorName, partyContact: created.vendorContact,
        partyPan: created.vendorPanVat, amount: Number(created.totalAmount), dateAd, dateBs,
        vendorBillNumber: created.vendorBillNumber, assetName: isFixedAsset ? items[0]?.description : null,
      }, attachmentUrls);

      // Ledger in the same transaction — all or nothing with the purchase:
      // DR Purchases / CR Accounts Payable, then (if paid now) DR Accounts Payable / CR Cash|Bank.
      await this.ledgerPosting.postPurchaseOrder(companyId, created.id, tx);
      if (payNow.type !== 'CREDIT' && paidNow > 0) {
        await this.applyPaymentTx(tx, companyId, created.id, {
          amount: paidNow, paymentMethod: payNow.paymentMethod, dateAd, referenceNumber: payNow.referenceNumber,
          bankAccountId: payNow.bankAccountId, chequeDate: payNow.chequeDate, attachments: payNowProof,
        });
      }

      if (inTx) await inTx(tx, created);

      return tx.purchaseOrder.findUniqueOrThrow({ where: { id: created.id }, include: { items: true, payments: true } });
    }, { timeout: 15000 });
    await notifyLowStock(this.notifications, companyId, moves);
    return saved;
  }

  async recordPayment(dto: RecordPaymentInput) {
    const payment = { ...parseBillPayment(dto), attachments: billAttachmentUrls(dto.companyId, (dto as { attachments?: unknown }).attachments) };
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id: dto.purchaseOrderId, companyId: dto.companyId, deletedAt: null },
    });
    if (!order) throw new NotFoundException('Purchase order not found');
    // Early, friendly check; the authoritative one is inside the transaction.
    if (!payment.fx) tdsForBillPayment(order, payment.amount);

    return this.prisma.$transaction((tx) => this.applyPaymentTx(tx, dto.companyId, order.id, payment));
  }

  // Adds a payment to a bill: `amount` is the cash paid; TDS on the bill is
  // kept back on top of it (shared tdsForPayment). Paid goes up by both, the
  // status follows, and the ledger gets DR Accounts Payable / CR Cash (or
  // Bank) / CR TDS Payable.
  // Also used by Transactions (PartyPaymentService): one payment spread over
  // several bills shares a groupId and a single cheque, made by the caller.
  async applyPaymentTx(tx: Prisma.TransactionClient, companyId: string, purchaseOrderId: string, payment: BillPayment, opts: { groupId?: string; skipCheque?: boolean } = {}) {
    // Take the row lock first (held until this transaction ends), then work
    // out the TDS from what is really there — a racing payment waits.
    const bill = await tx.purchaseOrder.update({
      where: { id: purchaseOrderId },
      data: { updatedAt: new Date() },
      select: {
        totalAmount: true, vatAmount: true, tdsRate: true, paidAmount: true, tdsWithheld: true, returnedAmount: true, returnedVat: true, vendorName: true, orderNumber: true,
        currency: true, exchangeRate: true, rateType: true,
      },
    });
    // Floating rate: the foreign amount clears its share at the bill's rate; the
    // cash that went out (at today's rate) differs by the exchange gain / loss.
    const fx = payment.fx ? this.floatingFx(bill, payment.fx) : null;
    const { tds, settles } = tdsForBillPayment(bill, fx ? fx.settles : payment.amount);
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
      await filePaymentProofMemoTx(tx, companyId, 'purchase', {
        billId: purchaseOrderId, billNumber: bill.orderNumber, partyName: bill.vendorName,
        amount: Number(p.amount), dateAd: payment.dateAd, notes: payment.notes,
      }, payment.attachments ?? []);
    }

    // Paid by cheque: tracked until it clears (Cheques page); a bounce undoes this payment.
    if (payment.paymentMethod === 'CHEQUE' && !opts.skipCheque) {
      await recordPaymentChequeTx(tx, companyId, {
        paymentId: p.id, received: false, chequeNumber: payment.referenceNumber!, partyName: bill.vendorName,
        amount: fx ? fx.cash : payment.amount, chequeDate: payment.chequeDate ?? payment.dateAd, issueDate: payment.dateAd, bankAccountId,
        referenceType: 'PURCHASE_ORDER', referenceId: purchaseOrderId, billNumber: bill.orderNumber,
      });
    }
    await this.ledgerPosting.postPaymentMade(companyId, p.id, tx);
    return p;
  }

  // Paying a foreign bill in its currency at today's rate: only for a FLOATING rate
  // (a FIXED rate was agreed, so the bill is paid in NPR at that rate).
  private floatingFx(bill: { currency: string | null; exchangeRate: unknown; rateType: string | null; paidAmount: unknown; totalAmount: unknown; vatAmount: unknown; returnedAmount: unknown; returnedVat: unknown }, fx: { foreignAmount: number; exchangeRate: number }) {
    if (bill.rateType !== 'FLOATING' || !bill.currency || bill.currency === 'NPR') {
      throw new BadRequestException('This bill is not at a floating exchange rate — pay it in NPR');
    }
    const due = round2(netOfReturns(bill).totalAmount - Number(bill.paidAmount));
    return forexSettle(due, Number(bill.exchangeRate), fx, bill.currency);
  }

  // Issued bills are locked (core/utils/bill-lock.ts): only the notes, when
  // the money is due and who placed the order can change. Totals, paidAmount
  // and status come from items and recorded payments, never the request.
  async update(id: string, companyId: string, data: any) {
    const order = await this.prisma.purchaseOrder.findFirst({ where: { id, companyId } });
    if (!order) throw new NotFoundException('Purchase order not found');
    if (order.status === 'CANCELLED') throw new BadRequestException('This bill is cancelled');
    if (order.status === 'COMPLETED') throw new BadRequestException('Cannot edit a completed order');
    // The vendor's bill number is compared as it would be saved (trimmed, '' = none).
    const billNo = data?.vendorBillNumber === undefined ? undefined : parseVendorBillNumber(data.vendorBillNumber);
    assertUnlockedEdit(order, billNo === undefined ? data : { ...data, vendorBillNumber: billNo }, LOCKED_PURCHASE_FIELDS, FILL_ONCE_PURCHASE_FIELDS);

    const edit: Prisma.PurchaseOrderUpdateInput = {};
    if (data?.notes !== undefined) edit.notes = data.notes;
    if (data?.dueDate !== undefined) {
      edit.dueDate = parseDueDate(data.dueDate, order.dateAd);
      edit.dueReminder = null; // a new due date: reminders start over
    }
    if (data?.orderedBy !== undefined) edit.orderedBy = parseOrderedBy(data.orderedBy);
    if (billNo && !order.vendorBillNumber) edit.vendorBillNumber = billNo;
    return this.prisma.purchaseOrder.update({ where: { id }, data: edit });
  }

  // DELETE is gone: an issued bill is cancelled instead (VAT Act s.29).
  async remove(_id: string, _companyId: string): Promise<never> {
    throw new BadRequestException("Bills can't be deleted — cancel the bill instead (it stays on record, marked cancelled)");
  }

  // Cancel a bill not paid yet (a paid one gets a debit note). It stays on
  // record: status CANCELLED, why / who / when. Its stock goes back out
  // (refused if already sold), and the ledger gets the exact opposite of its
  // entries dated today.
  async cancel(id: string, companyId: string, rawReason: unknown, userId?: string) {
    const reason = parseCancelReason(rawReason);
    const order = await this.prisma.purchaseOrder.findFirst({ where: { id, companyId }, include: { items: true } });
    if (!order) throw new NotFoundException('Purchase order not found');
    if (order.status === 'CANCELLED') throw new BadRequestException('This bill is already cancelled');
    if (order.deletedAt) throw new NotFoundException('Purchase order not found');
    if (order.isFixedAsset) throw new BadRequestException('This bill is for a fixed asset — remove it from Fixed Assets');
    if (['COMPLETED', 'PARTIALLY_PAID'].includes(order.status)) {
      throw new BadRequestException('This bill has payments — give a debit note for it instead');
    }
    if (await this.prisma.debitNote.count({ where: { companyId, purchaseOrderId: id, status: { notIn: ['CANCELLED', 'CLOSED'] } } })) {
      throw new BadRequestException('This bill has debit notes — cancel them first');
    }
    if (await this.prisma.payment.count({ where: { companyId, purchaseOrderId: id, voidedAt: null } })) {
      throw new BadRequestException('This bill has payments — give a debit note for it instead');
    }

    const now = new Date();
    const day = nepalDay(now);
    const moves: (StockMove | null)[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      await this.cancelBillTx(tx, companyId, order, reason, userId ?? null, now, day, moves);
      return tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { items: true, payments: true } });
    }, { timeout: 15000 });
    await notifyLowStock(this.notifications, companyId, moves);
    return result;
  }

  // The cancel itself, in the caller's transaction (Fixed Assets uses it too).
  async cancelBillTx(
    tx: Prisma.TransactionClient, companyId: string,
    order: { id: string; orderNumber: string; vendorName: string; status: string; items: { inventoryItemId: string | null; quantity: unknown; description: string }[] },
    reason: string, userId: string | null, now: Date, day: Date, moves: (StockMove | null)[] = [],
  ) {
    // Claim it first: two cancels racing can't both run.
    const claimed = await tx.purchaseOrder.updateMany({
      where: { id: order.id, companyId, status: order.status as any, deletedAt: null },
      data: { status: 'CANCELLED', cancelledAt: now, cancelReason: reason, cancelledBy: userId, deletedAt: now },
    });
    if (!claimed.count) throw new BadRequestException('This bill changed meanwhile — reload and try again');
    await this.ledgerPosting.reverseAsOfTx(tx, companyId, 'PURCHASE_ORDER', order.id, day, `Cancelled Purchase #${order.orderNumber} — ${order.vendorName}: ${reason}`);
    // Its VAT credit was already taken back (180-day rule): with the bill gone,
    // that is undone too, or VAT Receivable would be reduced twice. Read after
    // the claim (row locked), so a reversal booked meanwhile is seen.
    const { vatCreditReversedAt } = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: order.id }, select: { vatCreditReversedAt: true } });
    if (vatCreditReversedAt) {
      await this.ledgerPosting.reverseAsOfTx(tx, companyId, 'INPUT_VAT_REVERSAL', order.id, day, `Cancelled Purchase #${order.orderNumber} — lost VAT credit undone`);
    }
    // Stock already sold can't be taken back out: moveStockTx refuses, and the whole cancel with it.
    for (const item of order.items) {
      if (item.inventoryItemId) {
        moves.push(await moveStockTx(tx, companyId, {
          itemId: item.inventoryItemId, change: -Number(item.quantity), label: item.description,
          reason: `Purchase #${order.orderNumber} cancelled`, date: day,
        }));
      }
    }
    // Its papers stay filed in Memo: the bill is kept on record.
  }

  // JBL/PO/2083-84/0001, or PO/2083-84/0001 without an abbreviation; restarts each fiscal year.
  private async generateOrderNumber(companyId: string): Promise<string> {
    const n = await nextDocumentNumber(this.prisma, companyId, 'purchase');
    return `${n.abbreviation ? `${n.abbreviation}/` : ''}PO/${n.fy}/${n.seq}`;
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
