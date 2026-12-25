import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { assertCompanyHas, settingNewValue } from '../../../core/utils/plan-features';
import { assertTaskLink } from '../../../core/utils/task-link';
import { normalizeCreditTerms, refreshVatCreditDeadlinesTx } from '../../../core/utils/credit-terms';
import { CreateVendorDTO, UpdateVendorDTO } from '@easy-books/shared';
import { LedgerPostingService } from './ledger-posting.service';
import { PartyStatementService, StatementPeriod } from './party-statement.service';
import { assertOpeningCoversPaid } from '../../../core/utils/opening-paid';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import { binBillMemosTx, filesByReference, memoFiles, syncPartyPapersMemoTx } from '../../../core/utils/memo-filing';

@Injectable()
export class VendorServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly statements: PartyStatementService,
  ) {}

  // Each vendor carries its balance: opening + bills − payments − debit notes = what we still owe.
  async findAll(companyId: string) {
    const [vendors, balances] = await Promise.all([
      this.prisma.vendor.findMany({ where: { companyId, deletedAt: null }, orderBy: { createdAt: 'desc' } }),
      this.statements.vendorBalances(companyId),
    ]);
    // `files`: the vendor's papers in Memo → Supporting Documents (📎 on the list).
    const files = await filesByReference(this.prisma, companyId, { category: 'supporting_doc', docType: 'party' }, vendors.map((x) => x.id));
    return vendors.map((v) => ({ ...v, balance: balances.get(v.id), files: files.get(v.id) ?? [] }));
  }

  async findOne(id: string, companyId: string) {
    const vendor = await this.prisma.vendor.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!vendor) throw new NotFoundException('Vendor not found');
    return vendor;
  }

  statement(id: string, companyId: string, period: StatementPeriod = {}) {
    return this.statements.vendorStatement(companyId, id, period);
  }

  // The opening balance is posted with the vendor (DR Opening Balance Equity /
  // CR Accounts Payable), in the same transaction.
  // Payment terms and credit limit are a Standard feature: a smaller plan can
  // still save the party, and clear or keep what was saved before.
  private async assertTermsAllowed(companyId: string, dto: Record<string, unknown>, saved?: Record<string, unknown> | null) {
    // "Immediate" is the form's default and means no terms.
    const terms = dto.paymentTerms === 'Immediate' ? { ...dto, paymentTerms: null } : dto;
    if (settingNewValue(terms, ['paymentTerms', 'creditDays', 'creditLimit'], saved)) await assertCompanyHas(this.prisma, companyId, 'FEATURE_PARTY_TERMS');
  }

  async create(input: CreateVendorDTO) {
    const dto = normalizeCreditTerms(input);
    await this.assertTermsAllowed(dto.companyId, dto as Record<string, unknown>);
    await assertTaskLink(this.prisma, dto.companyId, dto.taskId);
    const { attachments, ...data } = dto;
    const files = billAttachmentUrls(dto.companyId, attachments);
    return this.prisma.$transaction(async (tx) => {
      const vendor = await tx.vendor.create({ data: data as any });
      // PAN/VAT certificate, agreement…: Memo → Supporting Documents.
      await syncPartyPapersMemoTx(tx, dto.companyId, 'vendor', vendor, files);
      await this.ledgerPosting.postOpeningBalanceTx(tx, dto.companyId, {
        party: 'VENDOR', partyId: vendor.id, partyName: vendor.name, amount: Number(vendor.openingBalance), date: vendor.createdAt,
      });
      return { ...vendor, files };
    });
  }

  async update(id: string, companyId: string, input: UpdateVendorDTO) {
    const vendor = await this.prisma.vendor.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!vendor) throw new NotFoundException('Vendor not found');
    const dto = normalizeCreditTerms(input, vendor);
    await assertTaskLink(this.prisma, companyId, dto.taskId);
    await this.assertTermsAllowed(companyId, dto as Record<string, unknown>, vendor);
    if (dto.openingBalance !== undefined) await assertOpeningCoversPaid(this.prisma, companyId, 'VENDOR', id, dto.openingBalance);
    // Files sent = the new set ([] = none); not sent = unchanged.
    const { attachments, ...data } = dto;
    const files = attachments === undefined ? undefined : billAttachmentUrls(companyId, attachments);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.vendor.update({ where: { id }, data: data as any });
      const memo = await syncPartyPapersMemoTx(tx, companyId, 'vendor', updated, files);
      // New terms or a written agreement: the VAT claim deadlines of its open bills follow.
      if (['paymentTerms', 'creditDays', 'creditAgreementDate'].some((k) => k in dto)) await refreshVatCreditDeadlinesTx(tx, companyId, updated);
      if (dto.openingBalance !== undefined && Number(updated.openingBalance) !== Number(vendor.openingBalance)) {
        await this.ledgerPosting.postOpeningBalanceTx(tx, companyId, {
          party: 'VENDOR', partyId: id, partyName: updated.name, amount: Number(updated.openingBalance), date: vendor.createdAt,
        });
      }
      return { ...updated, files: memo ? memoFiles(memo) : [] };
    });
  }

  async remove(id: string, companyId: string) {
    const vendor = await this.prisma.vendor.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!vendor) throw new NotFoundException('Vendor not found');
    // Deleting someone with money still owing would hide that balance from
    // the vendor list while it stays in the ledger.
    const due = (await this.statements.vendorBalances(companyId)).get(id)?.due ?? 0;
    if (Math.abs(due) > 0.005) {
      throw new BadRequestException(`Can't delete: we still owe ${vendor.name} NPR ${due.toLocaleString('en-IN')} — pay it (Transactions → Purchase Account) before deleting`);
    }
    // Its papers go to the Recycle Bin with it (and come back when it's restored).
    return this.prisma.$transaction(async (tx) => {
      await binBillMemosTx(tx, companyId, id, true);
      return tx.vendor.update({ where: { id }, data: { deletedAt: new Date() } });
    });
  }
}
