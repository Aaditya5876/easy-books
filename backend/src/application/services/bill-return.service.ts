import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { LedgerPostingService } from './ledger-posting.service';
import { NotificationServiceImpl } from './notification.service.impl';
import { adToBs, billTds } from '@easy-books/shared';
import { VAT_RATE } from '../../domain/vo';
import { moveStockTx, notifyLowStock, StockMove } from '../../../core/utils/stock-moves';
import { parseDate } from '../../../core/utils/bill-payment';
import { resolveClientTx } from '../../../core/utils/bill-party';

type Tx = Prisma.TransactionClient;
const EPS = 0.005;
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const n = (v: unknown) => Number(v ?? 0) || 0;

// CREDIT = credit note on a sale (customer returns / is overcharged);
// DEBIT  = debit note on a purchase (JBL returns goods to the vendor).
export type ReturnKind = 'CREDIT' | 'DEBIT';

export interface ReturnInput {
  orderId: string;
  dateAd: string;
  reason: string;
  lines?: { orderItemId: string; quantity: number }[];
  amount?: number; // before VAT, when no lines
  refund?: { amount: number; paymentMethod: string; bankAccountId?: string } | null;
  notes?: string;
}

export interface ReturnLineSaved {
  orderItemId: string;
  inventoryItemId: string | null;
  description: string;
  quantity: number;
  unitPrice: number; // before VAT, after the line's discount
  amount: number;
}

type Order = {
  id: string; isVat: boolean; totalAmount: unknown; vatAmount: unknown; tdsRate: unknown; tdsWithheld: unknown;
  paidAmount: unknown; returnedAmount: unknown; returnedVat: unknown;
  items: { id: string; inventoryItemId: string | null; description: string; quantity: unknown; lineTotal: unknown }[];
};

// What is left on a bill once returns are taken off, and the status that
// follows: nothing more due → COMPLETED, else PENDING / PARTIALLY_PAID.
function billAfter(order: Order, returned: number, returnedVat: number, paid: number) {
  const total = r2(n(order.totalAmount) - returned);
  const vat = r2(n(order.vatAmount) - returnedVat);
  // TDS on what is left of the bill (never less than what was already kept back).
  const tdsAmount = Math.max(n(order.tdsWithheld), billTds({ totalAmount: total, vatAmount: vat, tdsRate: n(order.tdsRate) }));
  const due = r2(total - paid - (tdsAmount - n(order.tdsWithheld)));
  const status = due <= EPS ? 'COMPLETED' : paid > EPS ? 'PARTIALLY_PAID' : 'PENDING';
  return { total, vat, tdsAmount, due, status } as const;
}

@Injectable()
export class BillReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly notifications: NotificationServiceImpl,
  ) {}

  // The table, order and field names that differ between the two kinds.
  private cfg(kind: ReturnKind) {
    return kind === 'CREDIT'
      ? { note: 'creditNote', order: 'salesOrder', orderKey: 'salesOrderId', numberKey: 'creditNoteNumber', partyKey: 'clientId', partyName: 'clientName', orderNumber: 'invoiceNumber', seq: 'creditNoteSequence', prefix: 'CN', label: 'Credit note', stockSign: 1 } as const
      : { note: 'debitNote', order: 'purchaseOrder', orderKey: 'purchaseOrderId', numberKey: 'debitNoteNumber', partyKey: 'vendorId', partyName: 'vendorName', orderNumber: 'orderNumber', seq: 'debitNoteSequence', prefix: 'DN', label: 'Debit note', stockSign: -1 } as const;
  }

  async list(kind: ReturnKind, companyId: string, orderId?: string) {
    const c = this.cfg(kind);
    return (this.prisma[c.note] as any).findMany({
      where: { companyId, ...(orderId ? { [c.orderKey]: orderId } : {}) },
      include: { [kind === 'CREDIT' ? 'client' : 'vendor']: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findById(kind: ReturnKind, companyId: string, id: string) {
    const c = this.cfg(kind);
    const note = await (this.prisma[c.note] as any).findFirst({ where: { id, companyId } });
    if (!note) throw new NotFoundException(`${c.label} not found`);
    return note;
  }

  async create(kind: ReturnKind, companyId: string, input: ReturnInput) {
    const c = this.cfg(kind);
    const date = parseDate(input.dateAd, 'Date');
    const reason = String(input.reason ?? '').trim();
    if (!reason) throw new BadRequestException('Reason is required');
    const hasLines = !!input.lines?.length;
    if (hasLines === !!input.amount) throw new BadRequestException('Give the returned lines or an amount (one of them)');

    const number = await this.nextNumber(kind, companyId);
    const moves: (StockMove | null)[] = [];
    const saved = await this.prisma.$transaction(async (tx) => {
      // Only this company's bill; locking it makes a racing payment / note wait.
      const found = await (tx[c.order] as any).findFirst({ where: { id: input.orderId, companyId, deletedAt: null }, select: { id: true } });
      if (!found) throw new NotFoundException(kind === 'CREDIT' ? 'Sales bill not found' : 'Purchase bill not found');
      const order = await (tx[c.order] as any).update({ where: { id: found.id }, data: { updatedAt: new Date() }, include: { items: true } }) as Order & Record<string, any>;
      if (order.status === 'CANCELLED') throw new BadRequestException('This bill is cancelled');
      if (order.isFixedAsset) throw new BadRequestException('This bill is for a fixed asset — sell or scrap it from Fixed Assets (Dispose)');

      // ── What is returned, before VAT ──
      let lines: ReturnLineSaved[] = [];
      let net: number;
      if (hasLines) {
        const already = await this.returnedQty(tx, kind, companyId, order.id);
        const seen = new Set<string>();
        for (const l of input.lines!) {
          if (seen.has(l.orderItemId)) throw new BadRequestException('Each bill line can be listed once');
          seen.add(l.orderItemId);
          const item = order.items.find((i) => i.id === l.orderItemId);
          if (!item) throw new BadRequestException('That line is not on this bill');
          const qty = Number(l.quantity);
          if (!(qty > 0)) throw new BadRequestException('Quantity to return must be more than 0');
          const left = r2(n(item.quantity) - (already.get(item.id) ?? 0));
          if (qty > left + 1e-9) {
            throw new BadRequestException(left <= 0 ? `"${item.description}" is already fully returned` : `Only ${left} of "${item.description}" can still be returned`);
          }
          const unitPrice = n(item.lineTotal) / n(item.quantity);
          lines.push({ orderItemId: item.id, inventoryItemId: item.inventoryItemId, description: item.description, quantity: qty, unitPrice: r2(unitPrice), amount: r2(unitPrice * qty) });
        }
        net = r2(lines.reduce((t, l) => t + l.amount, 0));
      } else {
        net = r2(Number(input.amount));
        if (!(net > 0)) throw new BadRequestException('Amount must be more than 0');
        lines = [];
      }
      let vat = order.isVat ? r2(net * VAT_RATE) : 0;
      let gross = r2(net + vat);

      // ── Never more than what is left of the bill ──
      const returned = n(order.returnedAmount);
      const left = r2(n(order.totalAmount) - returned);
      if (gross > left + EPS) {
        // A few paisa of rounding on the last return: take exactly what is left.
        if (gross - left <= 0.05 && left > 0) {
          vat = r2(n(order.vatAmount) - n(order.returnedVat));
          gross = left;
          net = r2(gross - vat);
        } else {
          throw new BadRequestException(left <= EPS ? 'This bill is already fully returned' : `More than what is left on the bill (NPR ${left})`);
        }
      }
      const newReturned = r2(returned + gross);
      const newReturnedVat = r2(n(order.returnedVat) + vat);

      // ── Refund: only when the bill was paid more than is now left ──
      const paid = n(order.paidAmount);
      const before = billAfter(order, newReturned, newReturnedVat, paid);
      const overpaid = r2(Math.max(0, -before.due));
      let refund = 0;
      let refundMethod: string | null = null;
      let refundBankAccountId: string | null = null;
      if (input.refund && Number(input.refund.amount) > 0) {
        refund = r2(Number(input.refund.amount));
        refundMethod = input.refund.paymentMethod;
        if (!['CASH', 'BANK_TRANSFER', 'CHEQUE', 'QR'].includes(refundMethod)) throw new BadRequestException('Refund method must be CASH, BANK_TRANSFER, CHEQUE or QR');
        refundBankAccountId = await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, input.refund.bankAccountId, refundMethod === 'CHEQUE' ? 'BANK_TRANSFER' : refundMethod);
        if (refund > overpaid + EPS) {
          throw new BadRequestException(overpaid <= EPS ? 'Nothing to refund: the bill was not paid more than what is left' : `Refund is more than was paid in excess (NPR ${overpaid})`);
        }
      }
      const after = billAfter(order, newReturned, newReturnedVat, r2(paid - refund));

      const partyName = order[c.partyName] as string;
      // A paid walk-in sale has no client record; if the customer keeps this
      // as credit with JBL, they need one so the credit is not lost.
      if (kind === 'CREDIT' && !order.clientId && after.due < -EPS) {
        const client = await resolveClientTx(tx, companyId, {
          name: order.clientName, contact: order.clientContact, address: order.clientAddress, panVat: order.clientPanVat,
        }, true);
        await tx.salesOrder.update({ where: { id: order.id }, data: { clientId: client.id } });
        await tx.creditNote.updateMany({ where: { companyId, salesOrderId: order.id, clientId: null }, data: { clientId: client.id } });
        order.clientId = client.id;
      }
      const note = await (tx[c.note] as any).create({
        data: {
          companyId, [c.partyKey]: order[c.partyKey], [c.orderKey]: order.id, [c.numberKey]: number,
          dateAd: date, dateBs: adToBs(date), reason, amount: gross, vatAmount: vat,
          items: lines as unknown as Prisma.InputJsonValue, refundAmount: refund, refundMethod,
          status: 'APPLIED', notes: input.notes,
        },
      });

      await (tx[c.order] as any).update({
        where: { id: order.id },
        data: { returnedAmount: newReturned, returnedVat: newReturnedVat, paidAmount: r2(paid - refund), tdsAmount: after.tdsAmount, status: after.status },
      });

      // Stock: a customer's return comes back in; goods sent back to a vendor go out.
      for (const l of lines) {
        if (!l.inventoryItemId) continue;
        moves.push(await moveStockTx(tx, companyId, {
          itemId: l.inventoryItemId, change: c.stockSign * l.quantity, label: l.description,
          reason: `${c.label} ${number} — ${partyName}`, date,
        }));
      }

      await this.ledgerPosting.postReturnNoteTx(tx, companyId, {
        kind, id: note.id, number, reason, partyName, date, net, vat, refund, refundMethod, refundBankAccountId,
      });
      return note;
    }, { timeout: 15000 });

    await notifyLowStock(this.notifications, companyId, moves);
    return saved;
  }

  // Undo a note: ledger, stock, and the bill's returned / paid amounts.
  async cancel(kind: ReturnKind, companyId: string, id: string) {
    const c = this.cfg(kind);
    const moves: (StockMove | null)[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      const note = await (tx[c.note] as any).findFirst({ where: { id, companyId } });
      if (!note) throw new NotFoundException(`${c.label} not found`);
      if (note.status === 'CANCELLED' || note.status === 'CLOSED') throw new BadRequestException(`This ${c.label.toLowerCase()} is already cancelled`);

      await this.ledgerPosting.reverseEntriesTx(tx, companyId, kind === 'CREDIT' ? 'CREDIT_NOTE' : 'DEBIT_NOTE', note.id);

      // Notes made before returns were tracked on the bill (items = null) only had ledger entries.
      const orderId = note[c.orderKey] as string | null;
      if (note.items !== null && orderId) {
        const order = await (tx[c.order] as any).update({ where: { id: orderId }, data: { updatedAt: new Date() }, include: { items: true } }) as Order & Record<string, any>;
        const returned = r2(n(order.returnedAmount) - n(note.amount));
        const returnedVat = r2(n(order.returnedVat) - n(note.vatAmount));
        const paid = r2(n(order.paidAmount) + n(note.refundAmount));
        const after = billAfter(order, returned, returnedVat, paid);
        await (tx[c.order] as any).update({
          where: { id: orderId },
          data: { returnedAmount: returned, returnedVat, paidAmount: paid, tdsAmount: after.tdsAmount, status: after.status },
        });
        for (const l of (note.items as ReturnLineSaved[])) {
          if (!l.inventoryItemId) continue;
          moves.push(await moveStockTx(tx, companyId, {
            itemId: l.inventoryItemId, change: -c.stockSign * l.quantity, label: l.description,
            reason: `${c.label} ${note[c.numberKey]} cancelled`,
          }));
        }
      }
      return (tx[c.note] as any).update({ where: { id: note.id }, data: { status: 'CANCELLED' } });
    }, { timeout: 15000 });
    await notifyLowStock(this.notifications, companyId, moves);
    return result;
  }

  // Qty already returned per bill line (notes not cancelled).
  private async returnedQty(tx: Tx, kind: ReturnKind, companyId: string, orderId: string) {
    const c = this.cfg(kind);
    const notes = await (tx[c.note] as any).findMany({
      where: { companyId, [c.orderKey]: orderId, status: { notIn: ['CANCELLED', 'CLOSED'] } },
      select: { items: true },
    }) as { items: ReturnLineSaved[] | null }[];
    const map = new Map<string, number>();
    for (const note of notes) for (const l of note.items ?? []) map.set(l.orderItemId, r2((map.get(l.orderItemId) ?? 0) + Number(l.quantity)));
    return map;
  }

  // CN/2083-84/0001 (JBL/CN/… with an abbreviation), per fiscal year.
  private async nextNumber(kind: ReturnKind, companyId: string): Promise<string> {
    const c = this.cfg(kind);
    const todayBs = adToBs(new Date());
    const [y, m] = todayBs.split('-').map((v) => parseInt(v, 10));
    const fyStart = m >= 4 ? y : y - 1;
    const fy = `${fyStart}-${String(fyStart + 1).slice(-2)}`;
    const updated = await (this.prisma.$transaction as any)(async (tx: any) => {
      const company = await tx.company.findUnique({ where: { id: companyId }, select: { sequenceFiscalYear: true } });
      if (!company) throw new BadRequestException('Company not found');
      const reset = company.sequenceFiscalYear !== fy;
      return tx.company.update({
        where: { id: companyId },
        data: { [c.seq]: reset ? 1 : { increment: 1 }, sequenceFiscalYear: fy },
        select: { abbreviation: true, [c.seq]: true },
      });
    }, { isolationLevel: 'Serializable' });
    const abbr = updated.abbreviation?.trim().toUpperCase();
    return `${abbr ? `${abbr}/` : ''}${c.prefix}/${fy}/${String(updated[c.seq]).padStart(4, '0')}`;
  }
}
