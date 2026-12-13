import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { LedgerPostingService } from './ledger-posting.service';
import { adToBs } from '@easy-books/shared';
import { daysUntil, nepalToday } from '../../../core/utils/bills-due';
import { nepalDay } from '../../../core/utils/bills-due';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import { fileGuaranteeMemoTx } from '../../../core/utils/memo-filing';

type Tx = Prisma.TransactionClient;
type Bg = Prisma.BankGuaranteeGetPayload<object>;

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

// Bank guarantees given (our bank guarantees us to a client) and received (a
// vendor's bank guarantees them to us). The guarantee is a promise and is not
// booked; its margin, commission and any claim are (LedgerPostingService.postBankGuaranteeTx).
@Injectable()
export class BankGuaranteeServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
  ) {}

  async findAll(companyId: string, filters?: { status?: string; direction?: string }) {
    const rows = await this.prisma.bankGuarantee.findMany({
      where: {
        companyId,
        ...(filters?.status ? { status: filters.status as any } : {}),
        ...(filters?.direction ? { direction: filters.direction } : {}),
      },
      include: { bankAccount: { select: { id: true, bankName: true, accountNumber: true } } },
      orderBy: { expiryDateAd: 'asc' },
    });
    const today = nepalToday();
    return rows.map((b) => ({ ...b, daysLeft: daysUntil(b.expiryDateAd, today) }));
  }

  async findById(id: string, companyId: string) {
    const bg = await this.prisma.bankGuarantee.findFirst({ where: { id, companyId }, include: { bankAccount: { select: { id: true, bankName: true, accountNumber: true } } } });
    if (!bg) throw new NotFoundException('Bank guarantee not found');
    return { ...bg, daysLeft: daysUntil(bg.expiryDateAd) };
  }

  async create(companyId: string, data: {
    direction?: 'GIVEN' | 'RECEIVED'; kind?: string | null; bgNumber: string; partyName: string; bankName?: string | null;
    bankAccountId?: string | null; amount: number; marginAmount?: number; commission?: number;
    issuedDateAd: string; expiryDateAd: string; purpose?: string | null; notes?: string | null; attachments?: unknown;
  }) {
    const certificate = billAttachmentUrls(companyId, data.attachments);
    const direction = data.direction ?? 'GIVEN';
    const given = direction === 'GIVEN';
    const issuedDate = new Date(data.issuedDateAd);
    const expiryDate = new Date(data.expiryDateAd);
    // Margin and commission are what OUR bank takes; a vendor's guarantee costs us nothing.
    const margin = given ? r2(Number(data.marginAmount ?? 0)) : 0;
    const commission = given ? r2(Number(data.commission ?? 0)) : 0;

    return this.prisma.$transaction(async (tx) => {
      // Ours comes from one of our bank accounts (the only one is used when not chosen).
      const bankAccountId = given
        ? await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, data.bankAccountId, 'BANK_TRANSFER')
        : null;
      const bank = bankAccountId ? await tx.bankAccount.findUnique({ where: { id: bankAccountId }, select: { bankName: true } }) : null;
      const bankName = (data.bankName ?? '').trim() || bank?.bankName;
      if (!bankName) throw new BadRequestException("Bank name is required (the bank that gave the guarantee)");

      const bg = await tx.bankGuarantee.create({
        data: {
          companyId, direction, kind: data.kind ?? null,
          bgNumber: data.bgNumber, partyName: data.partyName, bankName, bankAccountId,
          amount: data.amount, marginAmount: margin, commission,
          issuedDateAd: issuedDate, issuedDateBs: adToBs(issuedDate),
          expiryDateAd: expiryDate, expiryDateBs: adToBs(expiryDate),
          purpose: data.purpose, notes: data.notes, status: 'ACTIVE',
          ...(certificate.length ? { attachments: certificate } : {}),
        },
      });
      await fileGuaranteeMemoTx(tx, companyId, { ...bg, amount: Number(bg.amount), issuedDateAd: issuedDate }, certificate);
      await this.post(tx, companyId, bg, { type: 'ISSUE', date: issuedDate, commission });
      return bg;
    });
  }

  // Details only — never the amount, the bank or the company.
  async update(id: string, companyId: string, data: { bgNumber?: string; partyName?: string; kind?: string | null; purpose?: string | null; notes?: string | null; status?: string; attachments?: unknown }) {
    const { status, attachments, ...details } = data;
    // Only the certificate: allowed whatever the status (it is the record).
    if (attachments !== undefined && !status && !Object.values(details).some((v) => v !== undefined)) return this.setCertificate(id, companyId, attachments);
    if (status === 'RELEASED' || status === 'EXPIRED') return this.close(id, companyId, status);
    if (status === 'CLAIMED') {
      const bg = await this.active(this.prisma, id, companyId);
      return this.claim(id, companyId, { amount: Number(bg.amount) });
    }
    await this.active(this.prisma, id, companyId);
    if (attachments !== undefined) await this.setCertificate(id, companyId, attachments);
    return this.prisma.bankGuarantee.update({ where: { id }, data: details });
  }

  // Add, replace or (with []) remove the certificate; its Memo entry follows.
  private async setCertificate(id: string, companyId: string, attachments: unknown) {
    const certificate = billAttachmentUrls(companyId, attachments);
    return this.prisma.$transaction(async (tx) => {
      const bg = await tx.bankGuarantee.findFirst({ where: { id, companyId } });
      if (!bg) throw new NotFoundException('Bank guarantee not found');
      const updated = await tx.bankGuarantee.update({ where: { id }, data: { attachments: certificate.length ? certificate : Prisma.DbNull } });
      await fileGuaranteeMemoTx(tx, companyId, { ...bg, amount: Number(bg.amount) }, certificate);
      return updated;
    });
  }

  // The bank extends it: a new expiry date (and usually a fee).
  async extend(id: string, companyId: string, data: { expiryDateAd: string; commission?: number }) {
    return this.prisma.$transaction(async (tx) => {
      const bg = await this.active(tx, id, companyId);
      const expiry = new Date(data.expiryDateAd);
      if (expiry.getTime() <= bg.expiryDateAd.getTime()) throw new BadRequestException('The new expiry date must be after the current one');
      const commission = bg.direction === 'GIVEN' ? r2(Number(data.commission ?? 0)) : 0;
      const updated = await tx.bankGuarantee.update({
        where: { id },
        data: { expiryDateAd: expiry, expiryDateBs: adToBs(expiry), commission: { increment: commission }, reminderStage: null },
      });
      await this.post(tx, companyId, bg, { type: 'EXTEND', date: nepalDay(), commission });
      return updated;
    });
  }

  // Released by the party (work done) or expired: over, and the margin comes back.
  async close(id: string, companyId: string, status: 'RELEASED' | 'EXPIRED') {
    return this.prisma.$transaction(async (tx) => {
      const bg = await this.active(tx, id, companyId);
      const updated = await tx.bankGuarantee.update({ where: { id }, data: { status, closedAt: new Date() } });
      await this.post(tx, companyId, bg, { type: 'RELEASE', date: nepalDay() });
      return updated;
    });
  }

  // Claimed: the party asked the bank to pay (ours), or we asked a vendor's bank (theirs).
  async claim(id: string, companyId: string, data: { amount: number; dateAd?: string; bankAccountId?: string | null }) {
    return this.prisma.$transaction(async (tx) => {
      const bg = await this.active(tx, id, companyId);
      const amount = r2(Number(data.amount));
      if (!(amount > 0)) throw new BadRequestException('Claimed amount must be more than 0');
      if (amount > Number(bg.amount) + 0.005) throw new BadRequestException(`Claimed amount can't be more than the guarantee (NPR ${Number(bg.amount)})`);
      const date = data.dateAd ? new Date(data.dateAd) : new Date();
      // Claimed money from a vendor's bank comes into one of ours.
      const intoBank = bg.direction === 'RECEIVED'
        ? await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, data.bankAccountId, 'BANK_TRANSFER')
        : bg.bankAccountId;
      const updated = await tx.bankGuarantee.update({ where: { id }, data: { status: 'CLAIMED', claimedAmount: amount, closedAt: date, ...(bg.direction === 'RECEIVED' ? { bankAccountId: intoBank } : {}) } });
      await this.post(tx, companyId, { ...bg, bankAccountId: intoBank }, { type: 'CLAIM', date, claim: amount });
      return updated;
    });
  }

  async findExpiringSoon(companyId: string, withinDays: number = 30) {
    return (await this.findAll(companyId, { status: 'ACTIVE' })).filter((b) => b.daysLeft <= withinDays);
  }

  private async active(db: Tx | PrismaService, id: string, companyId: string) {
    const bg = await db.bankGuarantee.findFirst({ where: { id, companyId } });
    if (!bg) throw new NotFoundException('Bank guarantee not found');
    if (bg.status !== 'ACTIVE') throw new BadRequestException(`This guarantee is already ${bg.status.toLowerCase()}`);
    return bg;
  }

  private post(tx: Tx, companyId: string, bg: Bg, event: Parameters<LedgerPostingService['postBankGuaranteeTx']>[3]) {
    return this.ledgerPosting.postBankGuaranteeTx(tx, companyId, {
      id: bg.id, bgNumber: bg.bgNumber, partyName: bg.partyName, direction: bg.direction,
      bankAccountId: bg.bankAccountId, marginAmount: Number(bg.marginAmount),
    }, event);
  }
}
