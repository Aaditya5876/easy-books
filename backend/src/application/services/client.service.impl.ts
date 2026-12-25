import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { assertCompanyHas, settingNewValue } from '../../../core/utils/plan-features';
import { assertTaskLink } from '../../../core/utils/task-link';
import { normalizeCreditTerms } from '../../../core/utils/credit-terms';
import { CreateClientDTO, UpdateClientDTO } from '@easy-books/shared';
import { LedgerPostingService } from './ledger-posting.service';
import { PartyStatementService, StatementPeriod } from './party-statement.service';
import { assertOpeningCoversPaid } from '../../../core/utils/opening-paid';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import { binBillMemosTx, filesByReference, memoFiles, syncPartyPapersMemoTx } from '../../../core/utils/memo-filing';

@Injectable()
export class ClientServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly statements: PartyStatementService,
  ) {}

  // Each client carries its balance: opening + bills − payments − credit notes = what they still owe.
  async findAll(companyId: string) {
    const [clients, balances] = await Promise.all([
      this.prisma.client.findMany({ where: { companyId, deletedAt: null }, orderBy: { createdAt: 'desc' } }),
      this.statements.clientBalances(companyId),
    ]);
    // `files`: the client's papers in Memo → Supporting Documents (📎 on the list).
    const files = await filesByReference(this.prisma, companyId, { category: 'supporting_doc', docType: 'party' }, clients.map((x) => x.id));
    return clients.map((c) => ({ ...c, balance: balances.get(c.id), files: files.get(c.id) ?? [] }));
  }

  async findOne(id: string, companyId: string) {
    const client = await this.prisma.client.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!client) throw new NotFoundException('Client not found');
    return client;
  }

  statement(id: string, companyId: string, period: StatementPeriod = {}) {
    return this.statements.clientStatement(companyId, id, period);
  }

  // The opening balance is posted with the client (DR Accounts Receivable /
  // CR Opening Balance Equity), in the same transaction.
  // Payment terms and credit limit are a Standard feature: a smaller plan can
  // still save the party, and clear or keep what was saved before.
  private async assertTermsAllowed(companyId: string, dto: Record<string, unknown>, saved?: Record<string, unknown> | null) {
    // "Immediate" is the form's default and means no terms.
    const terms = dto.paymentTerms === 'Immediate' ? { ...dto, paymentTerms: null } : dto;
    if (settingNewValue(terms, ['paymentTerms', 'creditDays', 'creditLimit'], saved)) await assertCompanyHas(this.prisma, companyId, 'FEATURE_PARTY_TERMS');
  }

  async create(input: CreateClientDTO) {
    const dto = normalizeCreditTerms(input);
    await this.assertTermsAllowed(dto.companyId, dto as Record<string, unknown>);
    await assertTaskLink(this.prisma, dto.companyId, dto.taskId);
    const { attachments, ...data } = dto;
    const files = billAttachmentUrls(dto.companyId, attachments);
    return this.prisma.$transaction(async (tx) => {
      const client = await tx.client.create({ data: data as any });
      // PAN/VAT certificate, agreement…: Memo → Supporting Documents.
      await syncPartyPapersMemoTx(tx, dto.companyId, 'client', client, files);
      await this.ledgerPosting.postOpeningBalanceTx(tx, dto.companyId, {
        party: 'CLIENT', partyId: client.id, partyName: client.name, amount: Number(client.openingBalance), date: client.createdAt,
      });
      return { ...client, files };
    });
  }

  async update(id: string, companyId: string, input: UpdateClientDTO) {
    const client = await this.prisma.client.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!client) throw new NotFoundException('Client not found');
    const dto = normalizeCreditTerms(input, client);
    await assertTaskLink(this.prisma, companyId, dto.taskId);
    await this.assertTermsAllowed(companyId, dto as Record<string, unknown>, client);
    if (dto.openingBalance !== undefined) await assertOpeningCoversPaid(this.prisma, companyId, 'CLIENT', id, dto.openingBalance);
    // Files sent = the new set ([] = none); not sent = unchanged.
    const { attachments, ...data } = dto;
    const files = attachments === undefined ? undefined : billAttachmentUrls(companyId, attachments);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.client.update({ where: { id }, data: data as any });
      const memo = await syncPartyPapersMemoTx(tx, companyId, 'client', updated, files);
      if (dto.openingBalance !== undefined && Number(updated.openingBalance) !== Number(client.openingBalance)) {
        await this.ledgerPosting.postOpeningBalanceTx(tx, companyId, {
          party: 'CLIENT', partyId: id, partyName: updated.name, amount: Number(updated.openingBalance), date: client.createdAt,
        });
      }
      return { ...updated, files: memo ? memoFiles(memo) : [] };
    });
  }

  async remove(id: string, companyId: string) {
    const client = await this.prisma.client.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!client) throw new NotFoundException('Client not found');
    // Deleting someone with money still owing would hide that balance from
    // the client list while it stays in the ledger.
    const due = (await this.statements.clientBalances(companyId)).get(id)?.due ?? 0;
    if (Math.abs(due) > 0.005) {
      throw new BadRequestException(`Can't delete: ${client.name} still owes NPR ${due.toLocaleString('en-IN')} — receive it (Transactions → Sales Account) before deleting`);
    }
    // Its papers go to the Recycle Bin with it (and come back when it's restored).
    return this.prisma.$transaction(async (tx) => {
      await binBillMemosTx(tx, companyId, id, true);
      return tx.client.update({ where: { id }, data: { deletedAt: new Date() } });
    });
  }
}
