import { Injectable, NotFoundException, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { assertTaskLink } from '../../../core/utils/task-link';
import { resolveClientTx } from '../../../core/utils/bill-party';
import { LedgerPostingService } from './ledger-posting.service';
import { nextDocumentNumber } from '../../../core/utils/doc-number';
import { NotificationServiceImpl } from './notification.service.impl';
import { MailService } from './mail.service';
import { EMAIL_RE, quotationEmail } from '../../../core/utils/invoice-email';
import { pdfAttachment } from '../../../core/utils/pdf-attachment';
import { moveStockTx, notifyLowStock, StockMove } from '../../../core/utils/stock-moves';
import { CreateQuotationDTO, UpdateQuotationDTO, adToBs, billTds, computeBillTotals, printDesignOf } from '@easy-books/shared';
import { parseDueDate } from '../../../core/utils/bill-details';
import { parseTdsRate } from '../../../core/utils/tax-input';
import { nepalToday } from '../../../core/utils/bills-due';
import { billVat, lineVatExempt } from '../../../core/utils/line-vat';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import { binBillMemosTx, fileBillMemoTx, filesByReference, memoFiles as memoFilesOf, resyncQuotationMemosTx, syncQuotationMemoTx } from '../../../core/utils/memo-filing';

@Injectable()
export class QuotationServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly notifications: NotificationServiceImpl,
    private readonly mail: MailService,
  ) {}

  // Each quotation with `files`: those filed with it in Memo → Quotations (📎 on the list).
  async findAll(companyId: string) {
    const quotes = await this.prisma.quotation.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' } });
    const files = await filesByReference(this.prisma, companyId, { category: 'quotation' }, quotes.map((q) => q.id));
    return quotes.map((q) => ({ ...q, files: files.get(q.id) ?? [] }));
  }

  async findOne(id: string, companyId: string) {
    const q = await this.prisma.quotation.findFirst({ where: { id, companyId } });
    if (!q) throw new NotFoundException('Quotation not found');
    const files = await filesByReference(this.prisma, companyId, { category: 'quotation' }, [id]);
    return { ...q, files: files.get(id) ?? [] };
  }

  // The quotation with the company's letterhead details, for print / PDF / share.
  async printable(id: string, companyId: string) {
    const quotation = await this.findOne(id, companyId);
    const company = await this.prisma.company.findUnique({
      where: { id: quotation.companyId },
      select: { name: true, address: true, phone: true, email: true, panVat: true, logoUrl: true, printDesign: true },
    });
    const { printDesign, ...letterhead } = company ?? ({} as any);
    return { ...quotation, company: letterhead, design: printDesignOf(printDesign) };
  }

  // Email the quotation to the customer, with its PDF (made in the browser
  // from the printed copy) when the app sends one. Replies go to the company.
  async emailQuotation(id: string, companyId: string, body: { to?: unknown; note?: unknown; pdf?: unknown }) {
    const to = String(body?.to ?? '').trim();
    if (!EMAIL_RE.test(to) || to.length > 254) throw new BadRequestException('Enter a valid email address');
    const note = body?.note == null ? '' : String(body.note).trim().slice(0, 1000);
    const quotation = await this.findOne(id, companyId);
    const attachments = pdfAttachment(body?.pdf, quotation.quotationNumber);
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { name: true, address: true, phone: true, email: true, panVat: true },
    });
    const { subject, html } = quotationEmail(quotation, company, note);
    const sent = await this.mail.sendInvoice(to, subject, html, company?.email, attachments);
    if (!sent) throw new ServiceUnavailableException('The email could not be sent. Check the mail settings and try again.');
    return { sent: true, to };
  }

  // Valid until can't be before the quotation's own date.
  private assertValidity(dateAd: Date | null | undefined, validUntil: Date | null | undefined) {
    if (dateAd && validUntil && validUntil.getTime() < dateAd.getTime()) {
      throw new BadRequestException('"Valid until" can\'t be before the quotation date.');
    }
  }

  // Totals are always computed here — never trusted from the client.
  // subtotal = gross of the lines; discountTotal is taken off once (the same
  // shape as sales orders, so a converted bill posts the right amounts).
  // VAT 13% on the taxable lines + labour; VAT-exempt lines carry none.
  private computeTotals(
    items: Array<{ quantity: unknown; unitPrice: unknown; discountPercent?: unknown; vatExempt?: unknown }>,
    laborCharges: number,
    isVat: boolean,
  ) {
    const round = (v: number) => Number(v.toFixed(2));
    let subtotal = 0;
    let discountTotal = 0;
    const lines = items.map((item) => {
      const gross = round(Number(item.quantity) * Number(item.unitPrice));
      const discount = round((Number(item.quantity) * Number(item.unitPrice) * Number(item.discountPercent ?? 0)) / 100);
      subtotal += gross;
      discountTotal += discount;
      return { lineTotal: round(gross - discount), vatExempt: item.vatExempt === true };
    });
    const vatAmount = computeBillTotals({ lines, laborCharges, isVat }).vat;
    const taxable = subtotal - discountTotal + laborCharges;
    return { subtotal: round(subtotal), discountTotal: round(discountTotal), laborCharges: round(laborCharges), vatAmount, totalAmount: round(taxable + vatAmount) };
  }

  // Each line saved with its VAT-exempt flag worked out (the line's choice,
  // else the stock item's), so the quotation and its bill never differ.
  private async withVatFlags<T extends { inventoryItemId?: string | null; vatExempt?: unknown }>(companyId: string, items: T[]): Promise<(T & { vatExempt: boolean })[]> {
    const flags = await lineVatExempt(this.prisma, companyId, items);
    return items.map((i, n) => ({ ...i, vatExempt: flags[n] }));
  }

  // Labour lines are the source of laborCharges when the form sends them.
  private laborFrom(dto: { laborItems?: { amount: number }[] | null; laborCharges?: number | null }, fallback = 0) {
    if (Array.isArray(dto.laborItems)) return dto.laborItems.reduce((s, l) => s + Number(l.amount || 0), 0);
    if (dto.laborCharges != null) return Number(dto.laborCharges);
    return fallback;
  }

  private dates(dto: { dateAd?: string; validUntil?: string | null }) {
    const out: Record<string, Date | null> = {};
    if (dto.dateAd) {
      out.dateAd = new Date(dto.dateAd);
      if (Number.isNaN(out.dateAd.getTime())) throw new BadRequestException('Invalid quotation date');
    }
    if (dto.validUntil !== undefined) out.validUntil = dto.validUntil ? new Date(dto.validUntil) : null;
    if (out.validUntil && Number.isNaN(out.validUntil.getTime())) throw new BadRequestException('Invalid "valid until" date');
    return out;
  }

  async create(dto: CreateQuotationDTO) {
    await assertTaskLink(this.prisma, dto.companyId, dto.taskId);
    if (dto.status && dto.status !== 'ACTIVE') throw new BadRequestException('A new quotation starts ACTIVE');
    if (dto.remark === 'BILLED') throw new BadRequestException('"Billed" is set when the quotation is turned into a sale');
    const items = await this.withVatFlags(dto.companyId, dto.items);
    const totals = this.computeTotals(items, this.laborFrom(dto), !!dto.isVat);
    const dates = this.dates(dto);
    this.assertValidity(dates.dateAd, dates.validUntil);
    // The number is the server's — whatever the form typed is ignored.
    const { totalAmount: _clientTotal, quotationNumber: _typed, attachments, ...rest } = dto;
    const files = billAttachmentUrls(dto.companyId, attachments);
    return this.prisma.$transaction(async (tx) => {
      const quotationNumber = await this.nextQuotationNumberTx(tx, dto.companyId, dates.dateAd!);
      const quotation = await tx.quotation.create({
        data: { ...rest, items, ...totals, ...dates, dateBs: adToBs(dates.dateAd!), quotationNumber, status: 'ACTIVE' } as any,
      });
      // Listed in Memo → Quotations, with its files.
      await syncQuotationMemoTx(tx, quotation, files);
      return { ...quotation, files };
    });
  }

  // JBL/QT/2083-84/0001 — numbered per fiscal year of the quotation's date, in order. The advisory lock
  // makes two quotations saved at the same moment wait for each other, so
  // they never get the same number.
  private async nextQuotationNumberTx(tx: Prisma.TransactionClient, companyId: string, date: Date) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'quotation_number:' + companyId}))`;
    const todayBs = adToBs(date);
    const [bsYear, bsMonth] = todayBs.split('-').map(Number);
    const fyStart = bsMonth >= 4 ? bsYear : bsYear - 1;
    const fy = `${fyStart}-${String(fyStart + 1).slice(-2)}`;
    const company = await tx.company.findUnique({ where: { id: companyId }, select: { abbreviation: true } });
    const prefix = `${company?.abbreviation ? `${company.abbreviation.toUpperCase()}/` : ''}QT/${fy}/`;
    const existing = await tx.quotation.findMany({ where: { companyId, quotationNumber: { startsWith: prefix } }, select: { quotationNumber: true } });
    const last = existing.reduce((m, q) => Math.max(m, Number(q.quotationNumber.slice(prefix.length)) || 0), 0);
    return `${prefix}${String(last + 1).padStart(4, '0')}`;
  }

  async update(id: string, companyId: string, dto: UpdateQuotationDTO) {
    const existing = await this.prisma.quotation.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('Quotation not found');
    await assertTaskLink(this.prisma, companyId, dto.taskId);

    const moneyKeys = ['items', 'isVat', 'laborCharges', 'laborItems'] as const;
    const changesMoney = moneyKeys.some((k) => dto[k] !== undefined);
    // A billed quotation matches its bill: only its notes can change.
    if (existing.status === 'CONVERTED') {
      const changed = Object.entries(dto).filter(([k, v]) => v !== undefined && k !== 'description' && k !== 'taskId' && k !== 'attachments'
        && JSON.stringify(v) !== JSON.stringify(k === 'dateAd' || k === 'validUntil' ? (existing as any)[k]?.toISOString().slice(0, 10) ?? null : (existing as any)[k]));
      if (changed.length) {
        throw new BadRequestException('This quotation is already billed — only its notes can change. Change the sales bill instead.');
      }
    }
    // CONVERTED / BILLED are set only by convertToSalesOrder (it creates the bill).
    if (dto.status === 'CONVERTED' && existing.status !== 'CONVERTED') {
      throw new BadRequestException('Use "To Sale" to convert a quotation');
    }
    if (dto.remark === 'BILLED' && existing.remark !== 'BILLED') {
      throw new BadRequestException('"Billed" is set when the quotation is turned into a sale');
    }

    const { totalAmount: _t, quotationNumber: _n, attachments, ...rest } = dto as UpdateQuotationDTO & { quotationNumber?: unknown };
    // Files sent = the new set (none = removed); not sent = unchanged.
    const files = attachments === undefined ? undefined : billAttachmentUrls(companyId, attachments);
    const dates = this.dates(dto);
    this.assertValidity(dates.dateAd ?? existing.dateAd, dates.validUntil !== undefined ? dates.validUntil : existing.validUntil);
    const data: Record<string, unknown> = { ...rest, ...dates, ...(dates.dateAd ? { dateBs: adToBs(dates.dateAd) } : {}) };
    if (changesMoney) {
      const items = dto.items ? await this.withVatFlags(companyId, dto.items) : ((existing.items as any[]) ?? []);
      const labor = this.laborFrom(dto, Number(existing.laborCharges));
      Object.assign(data, this.computeTotals(items, labor, dto.isVat ?? existing.isVat));
      if (dto.items) data.items = items;
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.quotation.update({ where: { id }, data: data as any });
      const memo = await syncQuotationMemoTx(tx, updated, files);
      return { ...updated, files: memo ? memoFilesOf(memo) : [] };
    });
  }

  async remove(id: string, companyId: string) {
    const existing = await this.prisma.quotation.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('Quotation not found');
    if (existing.status === 'CONVERTED') {
      throw new BadRequestException('This quotation is already billed — delete the sales bill first, then the quotation.');
    }
    // Its Memo entry goes to the Recycle Bin.
    return this.prisma.$transaction(async (tx) => {
      await binBillMemosTx(tx, companyId, id, true);
      return tx.quotation.delete({ where: { id } });
    });
  }

  // To Sale: an udharo sales bill at the quoted prices. Optional:
  //   dueDate       when the client should pay (not before today)
  //   tdsRate       TDS % the client keeps back when paying
  //   acceptExpired bill it even though its Valid Until date has passed
  async convertToSalesOrder(id: string, companyId: string, opts: Record<string, unknown> = {}) {
    const quotation = await this.prisma.quotation.findFirst({ where: { id, companyId } });
    if (!quotation) throw new NotFoundException('Quotation not found');
    if (quotation.status === 'CONVERTED') throw new BadRequestException('Quotation already converted');
    if (quotation.status === 'EXPIRED') throw new BadRequestException('Cannot convert an expired quotation');
    if (quotation.remark === 'CANCELLED') throw new BadRequestException('This quotation is marked Cancelled. Change its remark first if the customer wants it after all.');
    const validTill = quotation.validUntil ? quotation.validUntil.toISOString().slice(0, 10) : null;
    if (validTill && validTill < nepalToday() && opts.acceptExpired !== true) {
      throw new BadRequestException(`This quotation expired on ${validTill}. Renew it with a new Valid Until date, or confirm to bill it at the quoted prices.`);
    }
    const tdsRate = parseTdsRate(opts.tdsRate);
    const dueDate = parseDueDate(opts.dueDate, new Date(`${nepalToday()}T00:00:00Z`));

    // Generate invoice number using same fiscal-year-aware logic
    const invoiceNumber = await this.generateInvoiceNumber(companyId);

    // Parse quotation items (stored as JSON array)
    const rawItems = Array.isArray(quotation.items) ? quotation.items : [];
    const items = rawItems as Array<{
      description?: string;
      quantity?: number;
      unit?: string;
      unitPrice?: number;
      discountPercent?: number;
      inventoryItemId?: string;
      vatExempt?: boolean;
    }>;

    if (items.length === 0) throw new BadRequestException('Quotation has no items to convert');

    // Item ids are read out of a JSON blob set at quotation-create time, not
    // re-validated since — confirm every referenced item still belongs to
    // this company before any stock gets decremented against it.
    const inventoryItemIds = [...new Set(items.map(i => i.inventoryItemId).filter((v): v is string => !!v))];
    if (inventoryItemIds.length) {
      const owned = await this.prisma.inventoryItem.count({ where: { id: { in: inventoryItemIds }, companyId } });
      if (owned !== inventoryItemIds.length) throw new BadRequestException('Quotation references an inventory item that no longer belongs to this company');
    }

    // Recompute line totals from quotation items
    const computedItems = items.map((item) => {
      const quantity = Number(item.quantity ?? 1);
      const unitPrice = Number(item.unitPrice ?? 0);
      const discountPercent = Number(item.discountPercent ?? 0);
      const gross = quantity * unitPrice;
      const discountAmount = Number(((gross * discountPercent) / 100).toFixed(2));
      const lineTotal = Number((gross - discountAmount).toFixed(2));
      return {
        inventoryItemId: item.inventoryItemId || null, // '' = not a stock item
        description: item.description ?? '',
        quantity,
        unit: item.unit ?? null,
        unitPrice,
        discountPercent,
        discountAmount,
        lineTotal,
        // As quoted (a quotation saved before lines had the flag was all taxable).
        vatExempt: item.vatExempt === true,
      };
    });
    const { split } = billVat(computedItems, Number(quotation.laborCharges), quotation.isVat);

    // Billed today (Nepal date), like any sale — not the server's clock time.
    const dateAd = new Date(`${nepalToday()}T00:00:00Z`);
    const dateBs = adToBs(dateAd);

    const moves: (StockMove | null)[] = [];
    const salesOrder = await this.prisma.$transaction(async (tx) => {
      // The sale is udharo (nothing paid yet), so the client must be a tracked
      // record: the quotation's client if it still exists, else the typed name
      // matched to an existing client or created — like a Sales bill.
      const stillThere = quotation.clientId
        ? await tx.client.findFirst({ where: { id: quotation.clientId, companyId, deletedAt: null }, select: { id: true } })
        : null;
      const client = await resolveClientTx(tx, companyId, {
        id: stillThere?.id, name: quotation.clientName, contact: quotation.clientContact,
        address: quotation.clientAddress, panVat: quotation.clientPanVat,
      }, true);
      const order = await tx.salesOrder.create({
        data: {
          companyId,
          clientId: client.id,
          // The bill stays on the same Workflow job as its quotation.
          taskId: quotation.taskId,
          clientName: client.name,
          clientContact: quotation.clientContact,
          clientAddress: quotation.clientAddress,
          clientPanVat: quotation.clientPanVat,
          // Nothing is paid when a quotation becomes a bill; payments are
          // recorded on the sale ("Receive Payment").
          paymentMethod: 'CREDIT',
          invoiceNumber,
          dateAd,
          dateBs,
          isVat: quotation.isVat,
          laborCharges: quotation.laborCharges,
          discountTotal: quotation.discountTotal,
          subtotal: quotation.subtotal,
          vatAmount: quotation.vatAmount,
          ...split,
          totalAmount: quotation.totalAmount,
          paidAmount: 0,
          tdsRate,
          tdsAmount: billTds({ totalAmount: Number(quotation.totalAmount), vatAmount: Number(quotation.vatAmount), tdsRate }),
          dueDate,
          status: 'PENDING',
          notes: `Converted from Quotation #${quotation.quotationNumber}`,
          items: { create: computedItems },
        },
        include: { items: true },
      });

      // Claim the quotation: only one of several simultaneous "To Sale"
      // clicks can move it ACTIVE → CONVERTED; the others roll back.
      const claimed = await tx.quotation.updateMany({
        where: { id, companyId, status: 'ACTIVE' },
        data: { status: 'CONVERTED', remark: 'BILLED', salesOrderId: order.id },
      });
      if (claimed.count === 0) throw new BadRequestException('Quotation already converted');

      // Memo: the quotation shows Billed, and its files go with the bill (Sales Bills).
      await resyncQuotationMemosTx(tx, companyId, [id]);
      const files = (await filesByReference(tx, companyId, { category: 'quotation' }, [id])).get(id) ?? [];
      await fileBillMemoTx(tx, companyId, 'sales', {
        id: order.id, number: invoiceNumber, partyName: client.name, partyContact: quotation.clientContact,
        amount: Number(order.totalAmount), dateAd, dateBs,
      }, files);

      // Deduct stock (never below zero), logged on each item.
      for (const item of computedItems) {
        if (item.inventoryItemId) {
          moves.push(await moveStockTx(tx, companyId, {
            itemId: item.inventoryItemId, change: -item.quantity, label: item.description,
            reason: `Sale #${invoiceNumber} — ${client.name} (from Quotation #${quotation.quotationNumber})`, date: dateAd,
          }));
        }
      }

      // Ledger in the same transaction — all or nothing with the bill.
      await this.ledgerPosting.postSalesOrder(companyId, order.id, tx);
      return order;
    });

    await notifyLowStock(this.notifications, companyId, moves);
    return salesOrder;
  }

  // A quotation turned into a sale takes the next sales invoice number.
  private async generateInvoiceNumber(companyId: string): Promise<string> {
    const n = await nextDocumentNumber(this.prisma, companyId, 'invoice');
    return `${n.abbreviation ?? 'INV'}/${n.fy}/${n.seq}`;
  }
}
