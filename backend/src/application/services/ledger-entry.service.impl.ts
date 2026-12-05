import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { CreateLedgerEntryDTO, UpdateLedgerEntryDTO, adToBs } from '@easy-books/shared';
import { LedgerPostingService } from './ledger-posting.service';

@Injectable()
export class LedgerEntryServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
  ) {}

  async findAll(companyId: string) {
    return this.prisma.ledgerEntry.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' } });
  }

  async findOne(id: string, companyId: string) {
    return this.prisma.ledgerEntry.findFirst({ where: { id, companyId } });
  }

  // Always creates a balanced debit+credit pair — see LedgerPostingService.postManualJournalEntry.
  async create(dto: CreateLedgerEntryDTO) {
    return this.ledgerPosting.postManualJournalEntry(dto.companyId, {
      debitAccountId: dto.debitAccountId,
      creditAccountId: dto.creditAccountId,
      amount: dto.amount,
      dateAd: dto.dateAd,
      description: dto.description,
    });
  }

  // Only a journal entry made here can be changed here; entries from bills,
  // transactions, payroll… change from where they were made.
  private async manualEntry(id: string, companyId: string, action: string) {
    const entry = await this.prisma.ledgerEntry.findFirst({ where: { id, companyId } });
    if (!entry) throw new NotFoundException('Ledger entry not found');
    if (entry.isAutoPosted || (entry.referenceType && entry.referenceType !== 'MANUAL_JOURNAL')) {
      throw new BadRequestException(`This entry was made by ${entry.referenceType ? entry.referenceType.toLowerCase().replace(/_/g, ' ') : 'the system'} — ${action} it there, not in the ledger.`);
    }
    return entry;
  }

  // Both lines of the journal entry move together, and neither may leave or
  // enter a closed year.
  async update(id: string, companyId: string, dto: UpdateLedgerEntryDTO) {
    const entry = await this.manualEntry(id, companyId, 'change');
    return this.prisma.$transaction(async (tx) => {
      const lines = entry.referenceId
        ? await tx.ledgerEntry.findMany({ where: { companyId: entry.companyId, referenceType: entry.referenceType, referenceId: entry.referenceId } })
        : [entry];
      const date = dto.dateAd ? new Date(dto.dateAd) : null;
      if (date && Number.isNaN(date.getTime())) throw new BadRequestException('Invalid date');
      await this.ledgerPosting.assertOpenTx(tx, entry.companyId, [...lines.map((l) => l.dateAd), ...(date ? [date] : [])]);
      await tx.ledgerEntry.updateMany({
        where: { id: { in: lines.map((l) => l.id) } },
        data: {
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(date ? { dateAd: date, dateBs: adToBs(date) } : {}),
        },
      });
      return tx.ledgerEntry.findUnique({ where: { id } });
    });
  }

  // Deletes both lines of the journal entry together and reverses both balances.
  async remove(id: string, companyId: string) {
    const entry = await this.manualEntry(id, companyId, 'delete');
    if (!entry.referenceId) {
      await this.ledgerPosting.assertOpenTx(this.prisma, entry.companyId, [entry.dateAd]);
      return this.ledgerPosting.reverseManualJournalEntry(entry.companyId, entry);
    }
    return this.prisma.$transaction((tx) => this.ledgerPosting.reverseEntriesTx(tx, entry.companyId, entry.referenceType!, entry.referenceId!));
  }
}
