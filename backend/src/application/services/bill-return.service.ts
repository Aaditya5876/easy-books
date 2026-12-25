import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { LedgerPostingService } from './ledger-posting.service';
import { nextDocumentNumber } from '../../../core/utils/doc-number';
import { NotificationServiceImpl } from './notification.service.impl';
import { adToBs, billTds, returnVatFor } from '@easy-books/shared';
import { moveStockTx, notifyLowStock, StockMove } from '../../../core/utils/stock-moves';
import { parseDate } from '../../../core/utils/bill-payment';
import { resolveClientTx } from '../../../core/utils/bill-party';
import { parseCancelReason } from '../../../core/utils/bill-lock';
import { nepalDay } from '../../../core/utils/bills-due';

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
  // Keep the VAT on the bill (see create()).
  vatRetained?: boolean;
}

export interface ReturnLineSaved {
  orderItemId: string;
  inventoryItemId: string | null;
  description: string;
  quantity: number;
  unitPrice: number; // before VAT, after the line's discount
  amount: number;
  vatExempt?: boolean; // a VAT-exempt line: no VAT comes off with it
}

type Order = {
  id: string; isVat: boolean; totalAmount: unknown; vatAmount: unknown; tdsRate: unknown; tdsWithheld: unknown;
  paidAmount: unknown; returnedAmount: unknown; returnedVat: unknown;
  taxableAmount?: unknown; exemptAmount?: unknown;
  items: { id: string; inventoryItemId: string | null; description: string; quantity: unknown; lineTotal: unknown; vatExempt?: boolean }[];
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
          lines.push({
            orderItemId: item.id, inventoryItemId: item.inventoryItemId, description: item.description, quantity: qty,
            unitPrice: r2(unitPrice), amount: r2(unitPrice * qty), ...(item.vatExempt ? { vatExempt: true } : {}),
          });
        }
        net = r2(lines.reduce((t, l) => t + l.amount, 0));
      } else {
        net = r2(Number(input.amount));
        if (!(net > 0)) throw new BadRequestException('Amount must be more than 0');
        lines = [];
      }
      // ── Keep the VAT on the bill? (partner's rule, VAT Act s.17(9)) ──
      // Returned after the bill's credit term (its due date; none = over), the
      // user may keep the VAT charged on the bill: only the amount before VAT
      // comes off and the VAT stays owed. Forced on for a purchase whose input
      // VAT credit was already taken back under the 180-day rule — taking the
      // VAT off again would reverse it twice.
      const forced = kind === 'DEBIT' && !!order.vatCreditReversedAt;
      const retain = forced || input.vatRetained === true;
      if (retain && !forced) {
        if (!order.isVat) throw new BadRequestException('This bill has no VAT — there is no VAT to keep');
        const due = order.dueDate ? (order.dueDate as Date).toISOString().slice(0, 10) : null;
        if (due && date.toISOString().slice(0, 10) <= due) {
          throw new BadRequestException(`The bill is still within its credit term (until ${due}) — the VAT comes off with the return`);
        }
      }

      // VAT only on taxable goods: returned lines by their own flag, an
      // amount-only return by the bill's taxable share.
      let vat = order.isVat && !retain ? returnVatFor(hasLines ? { lines } : { amount: net, bill: order }) : 0;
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
      // …nor more goods (before VAT) than are left: VAT kept on the bill by an
      // earlier return stays owed and can't be "returned" as goods.
      const goodsLeft = r2(left - (n(order.vatAmount) - n(order.returnedVat)));
      if (net > goodsLeft + EPS) {
        if (!(net - goodsLeft <= 0.05 && goodsLeft > 0)) {
          throw new BadRequestException(goodsLeft <= EPS ? 'This bill is already fully returned' : `More than what is left on the bill (NPR ${goodsLeft} before VAT)`);
        }
        // A few paisa of rounding on the last return (VAT kept): exactly what is left.
        if (retain) {
          net = goodsLeft;
          gross = goodsLeft;
        }
      }
      // The VAT-exempt part of the return (VAT register: exempt, not taxable).
      const billTaxable = order.taxableAmount == null ? null : n(order.taxableAmount);
      const billExempt = order.exemptAmount == null ? null : n(order.exemptAmount);
      const exemptPart = !order.isVat ? 0 : Math.min(net, hasLines
        ? r2(lines.filter((l) => l.vatExempt).reduce((t, l) => t + l.amount, 0))
        : billTaxable == null || billExempt == null || billTaxable + billExempt <= 0 ? 0 : r2(net * billExempt / (billTaxable + billExempt)));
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
          dateAd: date, dateBs: adToBs(date), reason, amount: gross, vatAmount: vat, vatRetained: retain, exemptAmount: exemptPart,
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

  // Undo a note (VAT Act s.29: never deleted): it stays on record as
  // CANCELLED with why and when; its ledger entries stay and the exact
  // opposite is booked today; stock and the bill's returned / paid amounts go
  // back to how they were.
  async cancel(kind: ReturnKind, companyId: string, id: string, rawReason?: unknown) {
    const c = this.cfg(kind);
    const reason = parseCancelReason(rawReason);
    const moves: (StockMove | null)[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      const note = await (tx[c.note] as any).findFirst({ where: { id, companyId } });
      if (!note) throw new NotFoundException(`${c.label} not found`);
      if (note.status === 'CANCELLED' || note.status === 'CLOSED') throw new BadRequestException(`This ${c.label.toLowerCase()} is already cancelled`);
      // Claim it first: two cancels racing can't both run.
      const now = new Date();
      const claimed = await (tx[c.note] as any).updateMany({
        where: { id: note.id, companyId, status: note.status },
        data: { status: 'CANCELLED', cancelledAt: now, cancelReason: reason },
      });
      if (!claimed.count) throw new BadRequestException(`This ${c.label.toLowerCase()} changed meanwhile — reload and try again`);

      const referenceType = kind === 'CREDIT' ? 'CREDIT_NOTE' : 'DEBIT_NOTE';
      await this.ledgerPosting.reverseAsOfTx(tx, companyId, referenceType, note.id, nepalDay(now), `Cancelled ${c.label} #${note[c.numberKey]}: ${reason}`);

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
            reason: `${c.label} ${note[c.numberKey]} cancelled`, date: nepalDay(now),
          }));
        }
      }
      return (tx[c.note] as any).findUniqueOrThrow({ where: { id: note.id } });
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

  // CN/2083-84/0001 (JBL/CN/… with an abbreviation), restarting each fiscal year.
  private async nextNumber(kind: ReturnKind, companyId: string): Promise<string> {
    const c = this.cfg(kind);
    const n = await nextDocumentNumber(this.prisma, companyId, kind === 'CREDIT' ? 'creditNote' : 'debitNote');
    return `${n.abbreviation ? `${n.abbreviation}/` : ''}${c.prefix}/${n.fy}/${n.seq}`;
  }
}
