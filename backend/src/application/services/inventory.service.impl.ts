import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { assertCompanyHas, settingNewValue } from '../../../core/utils/plan-features';
import { CreateInventoryItemDTO, UpdateInventoryItemDTO, adToBs, checkCustomFields, ItemFieldDef } from '@easy-books/shared';
import { NotificationServiceImpl } from './notification.service.impl';
import { LedgerPostingService } from './ledger-posting.service';
import { recordOpeningStockTx } from '../../../core/utils/stock-moves';

type Tx = Prisma.TransactionClient;

interface AdjustInventoryInput {
  adjustmentType: 'ADDITION' | 'SUBTRACTION' | 'RECOUNT';
  quantityChange: number;
  reason?: string;
  adjustedBy?: string;
}

@Injectable()
export class InventoryServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationServiceImpl,
    private readonly ledgerPosting: LedgerPostingService,
  ) {}

  private async maybeNotifyLowStock(
    companyId: string,
    item: { id: string; itemName: string | null; partNumber: string | null; lowStockThreshold: any },
    quantityBefore: number,
    quantityAfter: number,
  ) {
    const threshold = Number(item.lowStockThreshold);
    const wasLow = quantityBefore <= threshold;
    const isLow = quantityAfter <= threshold;
    if (!isLow || wasLow) return;

    const label = item.itemName || item.partNumber || 'Item';
    try {
      await this.notifications.notifyRole(companyId, ['ADMIN', 'ACCOUNTANT'], {
        type: 'LOW_STOCK',
        title: 'Low stock alert',
        message: `${label} has crossed its low-stock threshold (qty: ${quantityAfter})`,
        link: '/inventory',
        referenceType: 'INVENTORY_ITEM',
        referenceId: item.id,
      });
    } catch (err) {
      console.error('Notification dispatch failed:', (err as Error).message);
    }
  }

  async findAll(companyId: string) {
    return this.prisma.inventoryItem.findMany({
      where: { companyId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string, companyId: string) {
    return this.prisma.inventoryItem.findFirst({ where: { id, companyId, deletedAt: null } });
  }

  // Custom values are checked against the company's own item fields; an
  // empty expiry date clears it.
  private async prepare(companyId: string, dto: CreateInventoryItemDTO | UpdateInventoryItemDTO, isCreate: boolean) {
    const data: Record<string, unknown> = { ...dto };
    if ('expiryDate' in dto) data.expiryDate = dto.expiryDate ? new Date(`${dto.expiryDate}T00:00:00Z`) : null;
    if (isCreate || dto.customFields !== undefined) {
      const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { itemFields: true } });
      const defs = (Array.isArray(company?.itemFields) ? company!.itemFields : []) as unknown as ItemFieldDef[];
      const { errors, clean } = checkCustomFields(defs, dto.customFields as Record<string, unknown> | null | undefined);
      if (errors.length) throw new BadRequestException(errors.join('; '));
      data.customFields = Object.keys(clean).length ? clean : Prisma.JsonNull;
    }
    return data;
  }

  // The quantity typed when adding an item is stock already on the shelf: it
  // goes into the books as Opening Stock (qty × purchase price) and the Log.
  // Batch numbers and expiry are a Standard feature; a smaller plan can still
  // edit an item and keep (or clear) what was saved before.
  private async assertBatchAllowed(companyId: string, dto: object, saved?: Record<string, unknown> | null) {
    if (settingNewValue(dto as Record<string, unknown>, ['batchNo', 'expiryDate', 'expiryAlertDays'], saved)) {
      await assertCompanyHas(this.prisma, companyId, 'FEATURE_BATCH_EXPIRY');
    }
  }

  async create(dto: CreateInventoryItemDTO) {
    await this.assertBatchAllowed(dto.companyId, dto);
    const data = await this.prepare(dto.companyId, dto, true);
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.inventoryItem.create({ data: data as any });
      await recordOpeningStockTx(tx, this.ledgerPosting, item);
      return item;
    });
  }

  async update(id: string, companyId: string, dto: UpdateInventoryItemDTO) {
    const before = await this.prisma.inventoryItem.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!before) throw new NotFoundException('Inventory item not found');
    await this.assertBatchAllowed(companyId, dto, before);
    // Stock changes go through Adjust Stock, so each one is logged with a reason.
    if ((dto as any).quantity !== undefined && Number((dto as any).quantity) !== Number(before.quantity)) {
      throw new BadRequestException('Use Adjust Stock to change the quantity');
    }
    delete (dto as any).quantity;
    // Renaming: a name is required, and can't copy another item's name unless
    // the batch differs (same medicine, different batch, is a separate item).
    if (dto.itemName !== undefined) {
      const name = String(dto.itemName ?? '').trim();
      if (!name) throw new BadRequestException('Item name is required');
      dto.itemName = name;
      const batch = dto.batchNo !== undefined ? dto.batchNo : before.batchNo;
      const changed = name.toLowerCase() !== String(before.itemName ?? '').trim().toLowerCase() || (batch || null) !== (before.batchNo || null);
      const clash = changed && await this.prisma.inventoryItem.findFirst({
        where: { companyId, deletedAt: null, id: { not: id }, itemName: { equals: name, mode: 'insensitive' }, batchNo: batch || null },
        select: { id: true },
      });
      if (clash) throw new ConflictException(`Another item is already called "${name}"${batch ? ` (batch ${batch})` : ''}`);
    }
    const data = await this.prepare(companyId, dto, false);
    return this.prisma.inventoryItem.update({ where: { id }, data: data as any });
  }

  async remove(id: string, companyId: string) {
    const item = await this.prisma.inventoryItem.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!item) throw new NotFoundException('Inventory item not found');
    // Deleting an item added by mistake also takes its opening stock back out of the books.
    return this.prisma.$transaction(async (tx) => {
      await this.ledgerPosting.reverseEntriesTx(tx, companyId, 'OPENING_STOCK', id);
      return tx.inventoryItem.update({ where: { id }, data: { deletedAt: new Date() } });
    });
  }

  async adjust(id: string, companyId: string, dto: AdjustInventoryInput) {
    const item = await this.prisma.inventoryItem.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!item) throw new NotFoundException('Inventory item not found');

    // Unknown types used to fall through to the subtraction branch and
    // silently remove stock.
    if (!['ADDITION', 'SUBTRACTION', 'RECOUNT'].includes(dto.adjustmentType)) {
      throw new BadRequestException('Adjustment type must be ADDITION, SUBTRACTION or RECOUNT');
    }
    if (typeof dto.quantityChange !== 'number' || !Number.isFinite(dto.quantityChange)) {
      throw new BadRequestException('Quantity must be a number');
    }
    if (dto.adjustmentType !== 'RECOUNT' && dto.quantityChange <= 0) {
      throw new BadRequestException('Quantity to add or remove must be greater than 0');
    }

    const quantityBefore = Number(item.quantity);
    let quantityAfter: number;

    if (dto.adjustmentType === 'RECOUNT') {
      if (dto.quantityChange < 0) throw new BadRequestException('RECOUNT quantity must be non-negative');
      quantityAfter = dto.quantityChange;
    } else if (dto.adjustmentType === 'ADDITION') {
      quantityAfter = quantityBefore + dto.quantityChange;
    } else {
      quantityAfter = quantityBefore - dto.quantityChange;
      if (quantityAfter < 0) throw new BadRequestException('Adjustment would result in negative stock');
    }

    const quantityChange = quantityAfter - quantityBefore;
    const now = new Date();

    const adjustment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.inventoryAdjustment.create({
        data: {
          companyId,
          inventoryItemId: id,
          adjustmentType: dto.adjustmentType,
          quantityBefore,
          quantityChange,
          quantityAfter,
          reason: dto.reason,
          adjustedBy: dto.adjustedBy,
          dateAd: now,
          dateBs: adToBs(now),
        },
      });

      await tx.inventoryItem.update({
        where: { id },
        data: { quantity: quantityAfter },
      });

      return created;
    });

    await this.maybeNotifyLowStock(companyId, item, quantityBefore, quantityAfter);

    return adjustment;
  }

  // Tx-aware stock decrement for another module billing against inventory as
  // part of its own atomic operation (e.g. a fee invoice selling a uniform) —
  // this is the boundary other modules must call through instead of writing
  // to InventoryItem/InventoryAdjustment directly, so Inventory stays the only
  // place that knows how stock accounting works.
  async decrementForReferenceTx(
    tx: Tx,
    companyId: string,
    itemId: string,
    qty: number,
    reason: string,
  ) {
    if (!(qty > 0)) throw new BadRequestException('Quantity must be greater than zero');

    const item = await tx.inventoryItem.findFirst({ where: { id: itemId, companyId, deletedAt: null } });
    if (!item) throw new NotFoundException('Inventory item not found');

    const quantityBefore = Number(item.quantity);
    const quantityAfter = quantityBefore - qty;
    if (quantityAfter < 0) throw new BadRequestException(`Not enough stock for "${item.itemName}" — only ${quantityBefore} left`);

    await tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: quantityAfter } });
    await tx.inventoryAdjustment.create({
      data: {
        companyId,
        inventoryItemId: item.id,
        adjustmentType: 'SUBTRACTION',
        quantityBefore,
        quantityChange: -qty,
        quantityAfter,
        reason,
        dateAd: new Date(),
      },
    });

    return { item, quantityBefore, quantityAfter };
  }

  async getAdjustments(id: string, companyId: string) {
    const item = await this.prisma.inventoryItem.findFirst({ where: { id, companyId } });
    if (!item) throw new NotFoundException('Inventory item not found');

    return this.prisma.inventoryAdjustment.findMany({
      where: { inventoryItemId: id, companyId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
