import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { LedgerPostingService } from './ledger-posting.service';
import { PurchaseServiceImpl } from './purchase.service.impl';
import { adToBs } from '@easy-books/shared';
import { VAT_RATE } from '../../domain/vo';
import { nepalDay, nepalToday } from '../../../core/utils/bills-due';
import { parseCancelReason } from '../../../core/utils/bill-lock';
import { undoPaymentTx } from '../../../core/utils/cheques';

type Tx = Prisma.TransactionClient;

const ACC = {
  FIXED_ASSETS: 'Fixed Assets',
  ACCUMULATED_DEPRECIATION: 'Accumulated Depreciation',
  DEPRECIATION_EXPENSE: 'Depreciation Expense',
  GAIN_LOSS_ON_DISPOSAL: 'Gain/Loss on Disposal of Assets',
  VAT_PAYABLE: 'VAT Payable',
};

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const dayOf = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));
const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const daysBetween = (from: string, to: string) => Math.round((utc(to).getTime() - utc(from).getTime()) / 86_400_000);

type Asset = Prisma.FixedAssetGetPayload<object>;

// Straight-line depreciation by the day: (cost − salvage) spread evenly over
// the useful life, from the purchase date (or the last run) to `to`. Never
// more than what is left to depreciate.
export function depreciationFor(asset: Pick<Asset, 'cost' | 'salvageValue' | 'usefulLifeYears' | 'accumulatedDepreciation' | 'purchaseDateAd' | 'lastDepreciationDateAd'>, to: string) {
  const base = Number(asset.cost) - Number(asset.salvageValue);
  const remaining = r2(base - Number(asset.accumulatedDepreciation));
  if (base <= 0 || remaining <= 0) return 0;
  const from = dayOf(asset.lastDepreciationDateAd ?? asset.purchaseDateAd);
  const days = daysBetween(from, to);
  if (days <= 0) return 0;
  return Math.min(r2((base / (asset.usefulLifeYears * 365)) * days), remaining);
}

// Fixed assets: computers, furniture, vehicles… bought through a purchase bill
// (Fixed Assets instead of Purchase Expenses), depreciated with "Run
// depreciation" (straight-line, undo the latest run), and sold or scrapped
// with Dispose (depreciation up to that day first, then gain / loss).
@Injectable()
export class FixedAssetServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly purchases: PurchaseServiceImpl,
  ) {}

  async findAll(companyId: string) {
    if (!companyId) throw new BadRequestException('companyId is required');
    const rows = await this.prisma.fixedAsset.findMany({
      where: { companyId },
      include: { purchaseOrder: { select: { id: true, orderNumber: true, vendorName: true, totalAmount: true, paidAmount: true, status: true } } },
      orderBy: { purchaseDateAd: 'desc' },
    });
    const today = nepalToday();
    return rows.map((a) => ({
      ...a,
      bookValue: r2(Number(a.cost) - Number(a.accumulatedDepreciation)),
      // Depreciation a run today would add.
      dueNow: a.status === 'ACTIVE' ? depreciationFor(a, today) : 0,
    }));
  }

  async findById(id: string, companyId: string) {
    const asset = await this.prisma.fixedAsset.findFirst({ where: { id, companyId } });
    if (!asset) throw new NotFoundException('Fixed asset not found');
    return asset;
  }

  async create(companyId: string, data: {
    assetName: string; assetCode?: string | null; category?: string | null; purchaseDateAd: string;
    cost: number; isVat?: boolean; usefulLifeYears: number; salvageValue?: number;
    vendorName: string; vendorId?: string | null; vendorBillNumber?: string | null;
    payment?: unknown; paymentMethod?: 'CASH' | 'BANK' | 'CREDIT'; notes?: string | null; attachments?: unknown;
  }) {
    const cost = r2(Number(data.cost));
    const salvage = r2(Number(data.salvageValue ?? 0));
    if (!(cost > 0)) throw new BadRequestException('Cost must be more than 0');
    if (salvage >= cost) throw new BadRequestException('Salvage value must be less than the cost');
    if (dayOf(data.purchaseDateAd) > nepalToday()) throw new BadRequestException("Purchase date can't be in the future");
    // Older screens sent paymentMethod instead of a bill payment.
    const payment = data.payment ?? (data.paymentMethod === 'CASH' ? { type: 'FULL', paymentMethod: 'CASH' }
      : data.paymentMethod === 'BANK' ? { type: 'FULL', paymentMethod: 'BANK_TRANSFER' } : { type: 'CREDIT' });

    let assetId = '';
    await this.purchases.create({
      companyId, vendorId: data.vendorId ?? undefined, vendorName: data.vendorName, dateAd: data.purchaseDateAd,
      isVat: !!data.isVat, items: [{ description: data.assetName, quantity: 1, unitPrice: cost }],
      payment, vendorBillNumber: data.vendorBillNumber ?? undefined, notes: data.notes ?? undefined, isFixedAsset: true,
      attachments: data.attachments,
    }, async (tx, order) => {
      const purchaseDate = utc(dayOf(data.purchaseDateAd));
      const asset = await tx.fixedAsset.create({
        data: {
          companyId, assetName: data.assetName, assetCode: data.assetCode, category: data.category,
          purchaseDateAd: purchaseDate, purchaseDateBs: adToBs(purchaseDate),
          cost, usefulLifeYears: data.usefulLifeYears, salvageValue: salvage, notes: data.notes,
          purchaseOrderId: order.id,
        },
      });
      assetId = asset.id;
      // Buying fixed assets is an investing cash flow.
      await tx.ledgerAccount.updateMany({ where: { companyId, accountName: ACC.FIXED_ASSETS, cashFlowActivity: null }, data: { cashFlowActivity: 'INVESTING' } });
    });
    return this.prisma.fixedAsset.findUniqueOrThrow({ where: { id: assetId }, include: { purchaseOrder: { select: { id: true, orderNumber: true } } } });
  }

  // Details, useful life and salvage (they change future depreciation); never the cost or date.
  async update(id: string, companyId: string, data: { assetName?: string; assetCode?: string | null; category?: string | null; notes?: string | null; usefulLifeYears?: number; salvageValue?: number }) {
    const asset = await this.findById(id, companyId);
    if (asset.status !== 'ACTIVE' && (data.usefulLifeYears !== undefined || data.salvageValue !== undefined)) {
      throw new BadRequestException('This asset is disposed: only its name and notes can change');
    }
    const salvage = data.salvageValue ?? Number(asset.salvageValue);
    if (salvage >= Number(asset.cost)) throw new BadRequestException('Salvage value must be less than the cost');
    if (Number(asset.cost) - salvage < Number(asset.accumulatedDepreciation) - 0.005) {
      throw new BadRequestException('Salvage value is too high: more has already been depreciated');
    }
    return this.prisma.fixedAsset.update({ where: { id }, data });
  }

  // A wrong entry: only before any depreciation or disposal. Its bill is
  // CANCELLED, not deleted (VAT Act s.29): the bill and its payments stay on
  // record; each payment is voided (opposite entries today), a pending cheque
  // is cancelled, and the bill's own entries are reversed today.
  async remove(id: string, companyId: string, reason: unknown = 'Fixed asset entered by mistake', userId?: string) {
    const why = parseCancelReason(reason);
    return this.prisma.$transaction(async (tx) => {
      const asset = await tx.fixedAsset.findFirst({ where: { id, companyId } });
      if (!asset) throw new NotFoundException('Fixed asset not found');
      if (asset.status !== 'ACTIVE' || Number(asset.accumulatedDepreciation) > 0) {
        throw new BadRequestException("Can't delete: it has been depreciated or disposed (undo the depreciation run first)");
      }
      if (asset.purchaseOrderId) {
        const payments = await tx.payment.findMany({ where: { companyId, purchaseOrderId: asset.purchaseOrderId, voidedAt: null }, include: { cheque: true } });
        if (payments.some((p) => p.cheque && p.cheque.status === 'CLEARED')) {
          throw new BadRequestException("Can't delete: it was paid by a cheque that has cleared");
        }
        for (const p of payments) {
          if (p.cheque) await tx.cheque.update({ where: { id: p.cheque.id }, data: { status: 'CANCELLED' } });
          await undoPaymentTx(tx, companyId, p.id, (t, cid, pid, date) =>
            this.ledgerPosting.voidPaymentTx(t, cid, pid, date, `Payment undone — fixed asset ${asset.assetName ?? ''} removed`.trim()));
        }
        const order = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: asset.purchaseOrderId }, include: { items: true } });
        const now = new Date();
        await this.purchases.cancelBillTx(tx, companyId, order, why, userId ?? null, now, nepalDay(now));
      } else {
        await this.ledgerPosting.reverseEntriesTx(tx, companyId, 'FIXED_ASSET', asset.id); // made before assets had bills
      }
      return tx.fixedAsset.delete({ where: { id } });
    }, { timeout: 15000 });
  }

  // What a run up to `asOfDateAd` would book, per asset (nothing is saved).
  async previewDepreciation(companyId: string, asOfDateAd: string) {
    const to = this.checkRunDate(asOfDateAd);
    const assets = await this.prisma.fixedAsset.findMany({ where: { companyId, status: 'ACTIVE' }, orderBy: { purchaseDateAd: 'asc' } });
    const lines = assets.map((a) => ({ assetId: a.id, assetName: a.assetName, amount: depreciationFor(a, to) })).filter((l) => l.amount > 0);
    return { asOfDateAd: to, lines, total: r2(lines.reduce((s, l) => s + l.amount, 0)) };
  }

  // Manual "Run depreciation" up to a date (per the approved plan; never automatic).
  // One entry for the whole run: DR Depreciation Expense / CR Accumulated Depreciation.
  async runDepreciation(companyId: string, asOfDateAd: string) {
    const to = this.checkRunDate(asOfDateAd);
    return this.prisma.$transaction(async (tx) => {
      const assets = await tx.fixedAsset.findMany({ where: { companyId, status: 'ACTIVE' } });
      const lines = assets
        .map((a) => ({ asset: a, amount: depreciationFor(a, to) }))
        .filter((l) => l.amount > 0);
      const total = r2(lines.reduce((s, l) => s + l.amount, 0));
      if (!lines.length) return { assetsDepreciated: 0, totalDepreciation: 0, runId: null };

      const run = await tx.depreciationRun.create({
        data: {
          companyId, asOfDate: utc(to), total,
          lines: lines.map((l) => ({
            assetId: l.asset.id, amount: l.amount,
            prevAccumulated: Number(l.asset.accumulatedDepreciation),
            prevLastDate: l.asset.lastDepreciationDateAd ? dayOf(l.asset.lastDepreciationDateAd) : null,
          })) as unknown as Prisma.InputJsonValue,
        },
      });
      for (const l of lines) {
        await tx.fixedAsset.update({
          where: { id: l.asset.id },
          data: { accumulatedDepreciation: r2(Number(l.asset.accumulatedDepreciation) + l.amount), lastDepreciationDateAd: utc(to) },
        });
      }
      await this.postDepreciationTx(tx, companyId, run.id, total, utc(to), `Depreciation up to ${to} — ${lines.length} asset(s)`, 'FIXED_ASSET_DEPRECIATION');
      return { assetsDepreciated: lines.length, totalDepreciation: total, runId: run.id };
    });
  }

  async runs(companyId: string) {
    return this.prisma.depreciationRun.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 20 });
  }

  // Undo the latest run (e.g. wrong date) while nothing has happened after it.
  async undoLastRun(companyId: string) {
    return this.prisma.$transaction(async (tx) => {
      const run = await tx.depreciationRun.findFirst({ where: { companyId, undoneAt: null }, orderBy: { createdAt: 'desc' } });
      if (!run) throw new BadRequestException('There is no depreciation run to undo');
      const lines = run.lines as unknown as { assetId: string; amount: number; prevAccumulated: number; prevLastDate: string | null }[];
      for (const l of lines) {
        const a = await tx.fixedAsset.findFirst({ where: { id: l.assetId, companyId } });
        if (!a || a.status !== 'ACTIVE' || !a.lastDepreciationDateAd || dayOf(a.lastDepreciationDateAd) !== dayOf(run.asOfDate)) {
          throw new BadRequestException(`Can't undo: ${a?.assetName ?? 'an asset'} was disposed or depreciated again after this run`);
        }
        await tx.fixedAsset.update({
          where: { id: a.id },
          data: { accumulatedDepreciation: l.prevAccumulated, lastDepreciationDateAd: l.prevLastDate ? utc(l.prevLastDate) : null },
        });
      }
      await this.ledgerPosting.reverseEntriesTx(tx, companyId, 'FIXED_ASSET_DEPRECIATION', run.id);
      return tx.depreciationRun.update({ where: { id: run.id }, data: { undoneAt: new Date() } });
    });
  }

  // Sold or scrapped: depreciation up to that day first, then the asset and
  // its depreciation come out, the money (plus VAT if sold with VAT) comes in,
  // and the difference from its book value is a gain or a loss.
  async dispose(companyId: string, id: string, data: { disposalDateAd: string; disposalAmount: number; isVat?: boolean; paymentMethod?: string; bankAccountId?: string | null }) {
    const date = dayOf(data.disposalDateAd);
    if (date > nepalToday()) throw new BadRequestException("Disposal date can't be in the future");
    const proceeds = r2(Number(data.disposalAmount));
    if (!(proceeds >= 0)) throw new BadRequestException('Amount received must be 0 or more');
    const method = data.paymentMethod === 'BANK' ? 'BANK_TRANSFER' : (data.paymentMethod ?? 'CASH');

    return this.prisma.$transaction(async (tx) => {
      const asset = await tx.fixedAsset.findFirst({ where: { id, companyId } });
      if (!asset) throw new NotFoundException('Fixed asset not found');
      if (asset.status !== 'ACTIVE') throw new BadRequestException('Asset has already been disposed');
      if (date < dayOf(asset.purchaseDateAd)) throw new BadRequestException("Disposal date can't be before the purchase date");
      if (asset.lastDepreciationDateAd && date < dayOf(asset.lastDepreciationDateAd)) {
        throw new BadRequestException('Disposal date is before the last depreciation run — undo that run first');
      }

      const catchUp = depreciationFor(asset, date);
      const accumulated = r2(Number(asset.accumulatedDepreciation) + catchUp);
      const cost = Number(asset.cost);
      const bookValue = r2(cost - accumulated);
      const vat = data.isVat && proceeds > 0 ? r2(proceeds * VAT_RATE) : 0;
      const gainLoss = r2(proceeds - bookValue);
      const when = utc(date);
      const label = `Disposal of ${asset.assetName}`;

      if (catchUp > 0) {
        await this.postDepreciationTx(tx, companyId, asset.id, catchUp, when, `Depreciation up to ${date} — ${asset.assetName} (disposed)`, 'FIXED_ASSET_DISPOSAL');
      }
      const bankAccountId = proceeds > 0 && method !== 'CASH'
        ? await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, data.bankAccountId, method === 'CHEQUE' ? 'BANK_TRANSFER' : method)
        : null;
      const money = await this.ledgerPosting.moneyLineTx(tx, companyId, method === 'CHEQUE' ? 'BANK_TRANSFER' : method, bankAccountId, 'IN');
      const lines = [
        { account: ACC.ACCUMULATED_DEPRECIATION, type: 'ASSET', debit: accumulated },
        { ...money, debit: r2(proceeds + vat) },
        { account: ACC.FIXED_ASSETS, type: 'ASSET', credit: cost },
        { account: ACC.VAT_PAYABLE, type: 'LIABILITY', credit: vat, description: `VAT on sale of ${asset.assetName}` },
        gainLoss >= 0
          ? { account: ACC.GAIN_LOSS_ON_DISPOSAL, type: 'INCOME', credit: gainLoss }
          : { account: ACC.GAIN_LOSS_ON_DISPOSAL, type: 'INCOME', debit: -gainLoss },
      ];
      await this.ledgerPosting.postLines(tx, companyId, { date: when, description: label, referenceType: 'FIXED_ASSET_DISPOSAL', referenceId: asset.id, lines });

      return tx.fixedAsset.update({
        where: { id },
        data: {
          status: 'DISPOSED', disposalDateAd: when, disposalAmount: proceeds, disposalVat: vat,
          accumulatedDepreciation: accumulated, lastDepreciationDateAd: when,
        },
      });
    }, { timeout: 15000 });
  }

  private checkRunDate(asOfDateAd: string) {
    if (!asOfDateAd || Number.isNaN(Date.parse(asOfDateAd))) throw new BadRequestException('Choose the date to depreciate up to');
    const to = dayOf(asOfDateAd);
    if (to > nepalToday()) throw new BadRequestException("Can't depreciate up to a future date");
    return to;
  }

  private async postDepreciationTx(tx: Tx, companyId: string, referenceId: string, amount: number, date: Date, description: string, referenceType: string) {
    await this.ledgerPosting.postLines(tx, companyId, {
      date, description, referenceType, referenceId,
      lines: [
        { account: ACC.DEPRECIATION_EXPENSE, type: 'EXPENSE', debit: amount },
        { account: ACC.ACCUMULATED_DEPRECIATION, type: 'ASSET', credit: amount },
      ],
    });
  }
}
