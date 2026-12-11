import { nepalDay } from './bills-due';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { adToBs } from '@easy-books/shared';

type Tx = Prisma.TransactionClient;

// One stock change made by a bill (purchase, sale, quotation → sale, or a
// deleted bill putting stock back). Every move changes the quantity AND writes
// a line in the item's Log, so "why did Rice go from 100 to 15?" always has an
// answer. Moves that take stock out never go below zero.
export interface StockMove {
  itemId: string;
  itemName: string | null;
  partNumber: string | null;
  lowStockThreshold: unknown;
  before: number;
  after: number;
}

export async function moveStockTx(
  tx: Tx,
  companyId: string,
  p: { itemId: string; change: number; reason: string; label?: string; adjustedBy?: string; date?: Date; purchasePrice?: number },
): Promise<StockMove | null> {
  const change = Number(p.change);
  if (!change) return null;
  if (change < 0) {
    // Conditional decrement: two sales racing for the last units can't both pass.
    const taken = await tx.inventoryItem.updateMany({
      where: { id: p.itemId, companyId, quantity: { gte: -change } },
      data: { quantity: { decrement: -change } },
    });
    if (taken.count === 0) throw new BadRequestException(`Not enough stock for "${p.label ?? 'item'}"`);
  } else {
    await tx.inventoryItem.update({
      where: { id: p.itemId },
      data: { quantity: { increment: change }, ...(p.purchasePrice !== undefined ? { unitPurchasePrice: p.purchasePrice } : {}) },
    });
  }
  const item = await tx.inventoryItem.findUniqueOrThrow({
    where: { id: p.itemId },
    select: { id: true, itemName: true, partNumber: true, lowStockThreshold: true, quantity: true },
  });
  const after = Number(item.quantity);
  const before = after - change;
  const date = p.date ?? new Date();
  await tx.inventoryAdjustment.create({
    data: {
      companyId, inventoryItemId: item.id,
      adjustmentType: change > 0 ? 'ADDITION' : 'SUBTRACTION',
      quantityBefore: before, quantityChange: change, quantityAfter: after,
      reason: p.reason, adjustedBy: p.adjustedBy, dateAd: date, dateBs: adToBs(date),
    },
  });
  return { itemId: item.id, itemName: item.itemName, partNumber: item.partNumber, lowStockThreshold: item.lowStockThreshold, before, after };
}

// A move crossed the low-stock line (was above it, now at or below it).
export const crossedLowStock = (m: StockMove) => {
  const threshold = Number(m.lowStockThreshold);
  return m.after <= threshold && m.before > threshold;
};

// Sends the low-stock alert for moves that crossed the line. Call it AFTER the
// bill's transaction commits; a failed alert never breaks the bill.
export async function notifyLowStock(
  notifications: { notifyRole: (companyId: string, roles: string[], n: any) => Promise<unknown> },
  companyId: string,
  moves: (StockMove | null)[],
) {
  for (const m of moves) {
    if (!m || !crossedLowStock(m)) continue;
    try {
      await notifications.notifyRole(companyId, ['ADMIN', 'ACCOUNTANT'], {
        type: 'LOW_STOCK',
        title: 'Low stock alert',
        message: `${m.itemName || m.partNumber || 'Item'} has crossed its low-stock threshold (qty: ${m.after})`,
        link: '/inventory',
        referenceType: 'INVENTORY_ITEM',
        referenceId: m.itemId,
      });
    } catch (err) {
      console.error('Notification dispatch failed:', (err as Error).message);
    }
  }
}

// Stock typed in when an item is first added = goods already on the shelf.
// It shows in the item's Log and goes into the books as Opening Stock
// (qty × purchase price, DR Opening Stock / CR Opening Balance Equity).
export async function recordOpeningStockTx(
  tx: Tx,
  ledgerPosting: { postOpeningStockTx: (tx: Tx, companyId: string, p: { itemId: string; itemName: string; amount: number; date: Date }) => Promise<void> },
  item: { id: string; companyId: string; itemName: string | null; partNumber: string | null; quantity: unknown; unitPurchasePrice: unknown },
) {
  const qty = Number(item.quantity);
  if (!(qty > 0)) return;
  const now = nepalDay(); // today in Nepal, like a bill's date
  await tx.inventoryAdjustment.create({
    data: {
      companyId: item.companyId, inventoryItemId: item.id, adjustmentType: 'ADDITION',
      quantityBefore: 0, quantityChange: qty, quantityAfter: qty,
      reason: 'Opening stock', dateAd: now, dateBs: adToBs(now),
    },
  });
  await ledgerPosting.postOpeningStockTx(tx, item.companyId, {
    itemId: item.id, itemName: item.itemName || item.partNumber || 'Item',
    amount: qty * Number(item.unitPurchasePrice ?? 0), date: now,
  });
}
