import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { confirmPassword } from '../../../core/utils/password-confirm';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { binBillMemosTx, resyncQuotationMemosTx } from '../../../core/utils/memo-filing';
import { moveStockTx, notifyLowStock, StockMove } from '../../../core/utils/stock-moves';
import { LedgerPostingService } from './ledger-posting.service';
import { NotificationServiceImpl } from './notification.service.impl';

export type RecycleBinItemType =
  | 'client' | 'vendor' | 'employee' | 'inventory'
  | 'sales' | 'purchase' | 'task' | 'memo';

@Injectable()
export class RecycleBinServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly notifications: NotificationServiceImpl,
  ) {}

  // Same check + lockout as login (5 wrong → 15 min); throws 403 when wrong.
  async verifyPassword(userId: string, password: string): Promise<boolean> {
    await confirmPassword(this.prisma, userId, password);
    return true;
  }

  async list(companyId: string) {
    const where = { companyId, deletedAt: { not: null } };
    // Bills: only those deleted before cancelling existed. A cancelled bill is
    // kept on record (Sales / Purchase, marked cancelled), never in the bin.
    const billWhere = { ...where, status: { not: 'CANCELLED' as const } };

    const [clients, vendors, employees, inventory, sales, purchases, tasks, memos] = await Promise.all([
      this.prisma.client.findMany({ where, orderBy: { deletedAt: 'desc' }, select: { id: true, name: true, email: true, phone: true, deletedAt: true } }),
      this.prisma.vendor.findMany({ where, orderBy: { deletedAt: 'desc' }, select: { id: true, name: true, email: true, phone: true, deletedAt: true } }),
      this.prisma.employee.findMany({ where, orderBy: { deletedAt: 'desc' }, select: { id: true, name: true, designation: true, department: true, deletedAt: true } }),
      this.prisma.inventoryItem.findMany({ where, orderBy: { deletedAt: 'desc' }, select: { id: true, itemName: true, modelNo: true, brand: true, quantity: true, deletedAt: true } }),
      this.prisma.salesOrder.findMany({ where: billWhere, orderBy: { deletedAt: 'desc' }, select: { id: true, invoiceNumber: true, clientName: true, totalAmount: true, dateAd: true, deletedAt: true } }),
      this.prisma.purchaseOrder.findMany({ where: billWhere, orderBy: { deletedAt: 'desc' }, select: { id: true, orderNumber: true, vendorName: true, totalAmount: true, dateAd: true, deletedAt: true } }),
      this.prisma.task.findMany({ where, orderBy: { deletedAt: 'desc' }, select: { id: true, title: true, assignedTo: true, status: true, dueDate: true, deletedAt: true } }),
      this.prisma.memoDocument.findMany({ where, orderBy: { deletedAt: 'desc' }, select: { id: true, title: true, documentType: true, dateAd: true, deletedAt: true } }),
    ]);

    return { clients, vendors, employees, inventory, sales, purchases, tasks, memos };
  }

  async restore(id: string, type: RecycleBinItemType, companyId: string) {
    await this.verifyDeletedOwnership(id, type, companyId);
    const data = { deletedAt: null };
    switch (type) {
      // A client / vendor comes back with its papers (Memo → Supporting Documents).
      case 'client':    return this.prisma.$transaction(async (tx) => { await binBillMemosTx(tx, companyId, id, false); return tx.client.update({ where: { id }, data }); });
      case 'vendor':    return this.prisma.$transaction(async (tx) => { await binBillMemosTx(tx, companyId, id, false); return tx.vendor.update({ where: { id }, data }); });
      case 'employee':  return this.prisma.employee.update({ where: { id }, data });
      case 'inventory': return this.prisma.inventoryItem.update({ where: { id }, data });
      // A bill comes back whole: its ledger entries, its stock and its Memo papers.
      case 'sales':     return this.restoreSale(id, companyId);
      case 'purchase':  return this.restorePurchase(id, companyId);
      case 'task':      return this.prisma.task.update({ where: { id }, data });
      case 'memo':      return this.prisma.memoDocument.update({ where: { id }, data });
      default: throw new BadRequestException('Unknown item type');
    }
  }

  async permanentDelete(id: string, type: RecycleBinItemType, companyId: string) {
    await this.verifyDeletedOwnership(id, type, companyId);
    switch (type) {
      case 'client':    return this.prisma.client.delete({ where: { id } });
      case 'vendor':    return this.prisma.vendor.delete({ where: { id } });
      case 'employee':  return this.prisma.employee.delete({ where: { id } });
      case 'inventory': return this.prisma.inventoryItem.delete({ where: { id } });
      case 'task':      return this.prisma.task.delete({ where: { id } });
      case 'memo':      return this.prisma.memoDocument.delete({ where: { id } });
      // Bills are kept for IRD (VAT Act s.29): restorable, never deleted for good.
      case 'sales':
      case 'purchase':
        throw new BadRequestException('Bills are kept on record for IRD — they can be restored, not deleted for good');
      default: throw new BadRequestException('Unknown item type');
    }
  }

  private async verifyDeletedOwnership(id: string, type: RecycleBinItemType, companyId: string) {
    const where = { id, companyId, deletedAt: { not: null } } as any;
    let found: any = null;
    switch (type) {
      case 'client':    found = await this.prisma.client.findFirst({ where }); break;
      case 'vendor':    found = await this.prisma.vendor.findFirst({ where }); break;
      case 'employee':  found = await this.prisma.employee.findFirst({ where }); break;
      case 'inventory': found = await this.prisma.inventoryItem.findFirst({ where }); break;
      case 'sales':     found = await this.prisma.salesOrder.findFirst({ where: { ...where, status: { not: 'CANCELLED' } } }); break;
      case 'purchase':  found = await this.prisma.purchaseOrder.findFirst({ where: { ...where, status: { not: 'CANCELLED' } } }); break;
      case 'task':      found = await this.prisma.task.findFirst({ where }); break;
      case 'memo':      found = await this.prisma.memoDocument.findFirst({ where }); break;
    }
    if (!found) throw new NotFoundException('Item not found in recycle bin');
  }

  async emptyBin(companyId: string) {
    const where = { companyId, deletedAt: { not: null } } as any;
    await Promise.all([
      this.prisma.client.deleteMany({ where }),
      this.prisma.vendor.deleteMany({ where }),
      this.prisma.employee.deleteMany({ where }),
      this.prisma.inventoryItem.deleteMany({ where }),
      this.prisma.task.deleteMany({ where }),
      this.prisma.memoDocument.deleteMany({ where }),
    ]);
    return { success: true };
  }

  async cleanupOlderThan(companyId: string, days: number) {
    await purgeRecycleBin(this.prisma, companyId, days);
    return { success: true };
  }

  // Each one on its own: one that can't come back is listed in `skipped`.
  async restoreMany(companyId: string, items: RecycleBinRef[]) {
    let count = 0;
    const skipped: { type: RecycleBinItemType; id: string; reason: string }[] = [];
    for (const { id, type } of items) {
      try { await this.restore(id, type, companyId); count++; } catch (e) { skipped.push({ type, id, reason: e instanceof Error ? e.message : String(e) }); }
    }
    return { count, skipped };
  }

  async deleteMany(companyId: string, items: RecycleBinRef[]) {
    // All or nothing: a bill in the list (kept for IRD) refuses the whole request up front.
    if (items.some((i) => i.type === 'sales' || i.type === 'purchase')) {
      throw new BadRequestException('Bills are kept on record for IRD — they can be restored, not deleted for good');
    }
    for (const { id, type } of items) await this.permanentDelete(id, type, companyId);
    return { count: items.length };
  }

  // Everything back. Clients, vendors and items first (bills need them); then
  // each bill one by one, the same as restoring it alone — a bill that can't
  // come back (stock already sold, quotation billed again…) stays in the bin
  // and is listed in `skipped` with the reason.
  async restoreAll(companyId: string) {
    const where = { companyId, deletedAt: { not: null } } as any;
    const data = { deletedAt: null };
    const counts = await this.prisma.$transaction([
      this.prisma.client.updateMany({ where, data }),
      this.prisma.vendor.updateMany({ where, data }),
      this.prisma.employee.updateMany({ where, data }),
      this.prisma.inventoryItem.updateMany({ where, data }),
      this.prisma.task.updateMany({ where, data }),
    ]);
    let count = counts.reduce((s, c) => s + c.count, 0);
    const skipped: { type: RecycleBinItemType; id: string; number: string; reason: string }[] = [];
    // Cancelled bills are never in the bin (kept on record as cancelled).
    const billWhere = { ...where, status: { not: 'CANCELLED' as const } };
    const bills = [
      ...(await this.prisma.purchaseOrder.findMany({ where: billWhere, select: { id: true, orderNumber: true }, orderBy: { dateAd: 'asc' } })).map((b) => ({ type: 'purchase' as const, id: b.id, number: b.orderNumber })),
      ...(await this.prisma.salesOrder.findMany({ where: billWhere, select: { id: true, invoiceNumber: true }, orderBy: { dateAd: 'asc' } })).map((b) => ({ type: 'sales' as const, id: b.id, number: b.invoiceNumber })),
    ];
    for (const b of bills) {
      try {
        await (b.type === 'sales' ? this.restoreSale(b.id, companyId) : this.restorePurchase(b.id, companyId));
        count++;
      } catch (e) {
        skipped.push({ ...b, reason: e instanceof Error ? e.message : String(e) });
      }
    }
    // Papers left in the bin that no bill is waiting for.
    count += (await this.prisma.memoDocument.updateMany({ where, data })).count;
    return { count, skipped };
  }

  // A deleted sales bill back as it was: stock goes out again (refused if it
  // has been sold since), its ledger entries are booked again, its Memo papers
  // come back, and the quotation it was made from is billed again — unless that
  // quotation has been billed anew meanwhile (it would be billed twice).
  private async restoreSale(id: string, companyId: string) {
    const order = await this.prisma.salesOrder.findFirst({ where: { id, companyId, deletedAt: { not: null } }, include: { items: true } });
    if (!order) throw new NotFoundException('Item not found in recycle bin');
    const quoteNo = order.notes?.match(/^Converted from Quotation #(.+)$/)?.[1];
    const quote = quoteNo ? await this.prisma.quotation.findFirst({ where: { companyId, quotationNumber: quoteNo } }) : null;
    if (quote?.status === 'CONVERTED' && quote.salesOrderId && quote.salesOrderId !== id) {
      throw new BadRequestException(`Quotation ${quoteNo} has been billed again since — restoring ${order.invoiceNumber} would bill it twice`);
    }
    const restored = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.salesOrder.update({ where: { id }, data: { deletedAt: null } });
      for (const item of order.items) {
        if (item.inventoryItemId) {
          await moveStockTx(tx, companyId, {
            itemId: item.inventoryItemId, change: -Number(item.quantity), label: item.description,
            reason: `Sale #${order.invoiceNumber} restored`,
          }).catch((e) => {
            throw e instanceof BadRequestException
              ? new BadRequestException(`${order.invoiceNumber} can't be restored: ${e.message} — it was sold after this bill was deleted`)
              : e;
          });
        }
      }
      await this.ledgerPosting.postSalesOrder(companyId, id, tx);
      await binBillMemosTx(tx, companyId, id, false);
      if (quote && quote.status === 'ACTIVE') {
        await tx.quotation.update({ where: { id: quote.id }, data: { status: 'CONVERTED', remark: 'BILLED', salesOrderId: id } });
        await resyncQuotationMemosTx(tx, companyId, [quote.id]);
      }
      return updated;
    }, { timeout: 15000 });
    return restored;
  }

  // A deleted purchase bill back as it was: stock comes in again, its ledger
  // entries are booked again and its Memo papers come back. A fixed asset's
  // bill is not restored alone (the asset was deleted with it): add the asset again.
  private async restorePurchase(id: string, companyId: string) {
    const order = await this.prisma.purchaseOrder.findFirst({ where: { id, companyId, deletedAt: { not: null } }, include: { items: true } });
    if (!order) throw new NotFoundException('Item not found in recycle bin');
    if (order.isFixedAsset) throw new BadRequestException(`${order.orderNumber} was a fixed asset's bill — add the asset again in Fixed Assets instead`);
    const moves: (StockMove | null)[] = [];
    const restored = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.purchaseOrder.update({ where: { id }, data: { deletedAt: null } });
      for (const item of order.items) {
        if (item.inventoryItemId) {
          moves.push(await moveStockTx(tx, companyId, {
            itemId: item.inventoryItemId, change: Number(item.quantity), label: item.description,
            reason: `Purchase #${order.orderNumber} restored`,
          }));
        }
      }
      await this.ledgerPosting.postPurchaseOrder(companyId, id, tx);
      await binBillMemosTx(tx, companyId, id, false);
      return updated;
    }, { timeout: 15000 });
    await notifyLowStock(this.notifications, companyId, moves);
    return restored;
  }

  async getSettings(companyId: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { recycleBinRetentionDays: true } });
    return { retentionDays: company?.recycleBinRetentionDays ?? 0 };
  }

  async updateSettings(companyId: string, retentionDays: number) {
    if (!RETENTION_CHOICES.includes(retentionDays)) {
      throw new BadRequestException(`retentionDays must be one of ${RETENTION_CHOICES.join(', ')} (0 = never)`);
    }
    await this.prisma.company.update({ where: { id: companyId }, data: { recycleBinRetentionDays: retentionDays || null } });
    return { retentionDays };
  }
}

export type RecycleBinRef = { id: string; type: RecycleBinItemType };

export const RETENTION_CHOICES = [0, 7, 15, 30, 60, 90, 180, 365];

// Permanently removes bin items deleted more than `days` ago. Shared by the
// manual cleanup endpoint and the nightly job (ScheduledTasksService).
export async function purgeRecycleBin(prisma: PrismaService, companyId: string, days: number) {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const where = { companyId, deletedAt: { not: null, lte: cutoff } } as any;
  const counts = await Promise.all([
    prisma.client.deleteMany({ where }),
    prisma.vendor.deleteMany({ where }),
    prisma.employee.deleteMany({ where }),
    prisma.inventoryItem.deleteMany({ where }),
    prisma.task.deleteMany({ where }),
    prisma.memoDocument.deleteMany({ where }),
  ]);
  return counts.reduce((s, c) => s + c.count, 0);
}
