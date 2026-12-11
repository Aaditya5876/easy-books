import { BadRequestException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

type Db = Prisma.TransactionClient | PrismaClient;

// What has been paid (vendor) / received (client) towards a party's opening
// balance from Transactions — payments with no bill that are not undone.
export async function openingPaid(db: Db, companyId: string, kind: 'VENDOR' | 'CLIENT', partyId: string): Promise<number> {
  const where = kind === 'VENDOR'
    ? { companyId, vendorId: partyId, purchaseOrderId: null, voidedAt: null }
    : { companyId, clientId: partyId, salesOrderId: null, voidedAt: null };
  const sum = await db.payment.aggregate({ where, _sum: { amount: true } });
  return Math.round(Number(sum._sum.amount ?? 0) * 100) / 100;
}

// The opening balance can't be set below what was already paid against it.
export async function assertOpeningCoversPaid(db: Db, companyId: string, kind: 'VENDOR' | 'CLIENT', partyId: string, opening: unknown) {
  const paid = await openingPaid(db, companyId, kind, partyId);
  if (paid > 0 && Number(opening ?? 0) + 0.005 < paid) {
    throw new BadRequestException(`NPR ${paid.toLocaleString('en-IN')} has already been ${kind === 'VENDOR' ? 'paid' : 'received'} against the opening balance, so it can't be less than that`);
  }
}
