import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { assertTaskLink } from '../../../core/utils/task-link';
import { resolveClientTx } from '../../../core/utils/bill-party';
import { LedgerPostingService } from './ledger-posting.service';
import { NotificationServiceImpl } from './notification.service.impl';
import { moveStockTx, notifyLowStock, StockMove } from '../../../core/utils/stock-moves';
import { CreateQuotationDTO, UpdateQuotationDTO, adToBs, billTds } from '@easy-books/shared';
import { parseDueDate } from '../../../core/utils/bill-details';
import { parseTdsRate } from '../../../core/utils/tax-input';
import { nepalToday } from '../../../core/utils/bills-due';
import { VAT_RATE } from '../../domain/vo';

@Injectable()
export class QuotationServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly notifications: NotificationServiceImpl,
  ) {}

  async findAll(companyId: string) {
    return this.prisma.quotation.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' } });
  }

  async findOne(id: string, companyId: string) {
    const q = await this.prisma.quotation.findFirst({ where: { id, companyId } });
    if (!q) throw new NotFoundException('Quotation not found');
    return q;
  }

  // Totals are always computed here — never trusted from the client.
  // subtotal = gross of the lines; discountTotal is taken off once (the same
  // shape as sales orders, so a converted bill posts the right amounts).
  private computeTotals(
    items: Array<{ quantity: unknown; unitPrice: unknown; discountPercent?: unknown }>,
    laborCharges: number,
    isVat: boolean,
  ) {
    const round = (v: number) => Number(v.toFixed(2));
    let subtotal = 0;
    let discountTotal = 0;
    for (const item of items) {
      const gross = Number(item.quantity) * Number(item.unitPrice);
      subtotal += round(gross);
      discountTotal += round((gross * Number(item.discountPercent ?? 0)) / 100);
    }
    const taxable = subtotal - discountTotal + laborCharges;
    const vatAmount = isVat ? round(taxable * VAT_RATE) : 0;
    return { subtotal: round(subtotal), discountTotal: round(discountTotal), laborCharges: round(laborCharges), vatAmount, totalAmount: round(taxable + vatAmount) };
  }

  // Labour lines are the source of laborCharges when the form sends them.
  private laborFrom(dto: { laborItems?: { amount: number }[] | null; laborCharges?: number | null }, fallback = 0) {
    if (Array.isArray(dto.laborItems)) return dto.laborItems.reduce((s, l) => s + Number(l.amount || 0), 0);
    if (dto.laborCharges != null) return Number(dto.laborCharges);
    return fallback;
  }

  private dates(dto: { dateAd?: string; validUntil?: string | null }) {
    const out: Record<string, Date | null> = {};
    if (dto.dateAd) out.dateAd = new Date(dto.dateAd);
    if (dto.validUntil !== undefined) out.validUntil = dto.validUntil ? new Date(dto.validUntil) : null;
    return out;
  }

  async create(dto: CreateQuotationDTO) {
    await assertTaskLink(this.prisma, dto.companyId, dto.taskId);
    if (dto.status && dto.status !== 'ACTIVE') throw new BadRequestException('A new quotation starts ACTIVE');
    const totals = this.computeTotals(dto.items, this.laborFrom(dto), !!dto.isVat);
    // The number is the server's — whatever the form typed is ignored.
    const { totalAmount: _clientTotal, quotationNumber: _typed, ...rest } = dto;
    return this.prisma.$transaction(async (tx) => {
      const quotationNumber = await this.nextQuotationNumberTx(tx, dto.companyId);
      return tx.quotation.create({
        data: { ...rest, ...totals, ...this.dates(dto), quotationNumber, status: 'ACTIVE' } as any,
      });
    });
  }

  // JBL/QT/2083-84/0001 — numbered per fiscal year, in order. The advisory lock
  // makes two quotations saved at the same moment wait for each other, so
  // they never get the same number.
  private async nextQuotationNumberTx(tx: Prisma.TransactionClient, companyId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'quotation_number:' + companyId}))`;
    const todayBs = adToBs(new Date());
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
    if (existing.status === 'CONVERTED' && (changesMoney || (dto.status && dto.status !== 'CONVERTED'))) {
      throw new BadRequestException('This quotation is already billed — its items and status can no longer change');
    }
    // CONVERTED is set only by convertToSalesOrder (it creates the bill).
    if (dto.status === 'CONVERTED' && existing.status !== 'CONVERTED') {
      throw new BadRequestException('Use "To Sale" to convert a quotation');
    }

    const { totalAmount: _t, quotationNumber: _n, ...rest } = dto as UpdateQuotationDTO & { quotationNumber?: unknown };
    const data: Record<string, unknown> = { ...rest, ...this.dates(dto) };
    if (changesMoney) {
      const items = (dto.items ?? (existing.items as any[]) ?? []) as any[];
      const labor = this.laborFrom(dto, Number(existing.laborCharges));
      Object.assign(data, this.computeTotals(items, labor, dto.isVat ?? existing.isVat));
    }
    return this.prisma.quotation.update({ where: { id }, data: data as any });
  }

  async remove(id: string, companyId: string) {
    const existing = await this.prisma.quotation.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('Quotation not found');
    return this.prisma.quotation.delete({ where: { id } });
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
      };
    });

    const dateAd = new Date();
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
        data: { status: 'CONVERTED', remark: 'BILLED' },
      });
      if (claimed.count === 0) throw new BadRequestException('Quotation already converted');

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

  private async generateInvoiceNumber(companyId: string): Promise<string> {
    const todayBs = adToBs(new Date());
    const bsYear = parseInt(todayBs.split('-')[0]);
    const bsMonth = parseInt(todayBs.split('-')[1]);
    const fyStart = bsMonth >= 4 ? bsYear : bsYear - 1;
    const currentFiscalYear = `${fyStart}-${String(fyStart + 1).slice(-2)}`;

    const updated = await (this.prisma.$transaction as any)(async (tx: any) => {
      const company = await tx.company.findUnique({
        where: { id: companyId },
        select: { abbreviation: true, invoiceSequence: true, sequenceFiscalYear: true },
      });
      if (!company) throw new BadRequestException('Company not found');
      const needsReset = company.sequenceFiscalYear !== currentFiscalYear;
      return tx.company.update({
        where: { id: companyId },
        data: {
          invoiceSequence: needsReset ? 1 : { increment: 1 },
          sequenceFiscalYear: currentFiscalYear,
        },
        select: { abbreviation: true, invoiceSequence: true },
      });
    }, { isolationLevel: 'Serializable' });

    const abbr = (updated.abbreviation ?? 'INV').toUpperCase();
    const seq = String(updated.invoiceSequence).padStart(4, '0');
    return `${abbr}/${currentFiscalYear}/${seq}`;
  }
}
