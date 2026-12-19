import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { CreateMemoDocumentDTO, UpdateMemoDocumentDTO } from '@easy-books/shared';
import { assertTaskLink } from '../../../core/utils/task-link';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import { Prisma } from '@prisma/client';

// The Memo form sends plain YYYY-MM-DD dates ('' for blank ones); the
// columns are DateTime, which rejected them — no document could be saved.
const DATE_FIELDS = ['dateAd', 'startDate', 'endDate', 'deliveryDate', 'dueDate', 'validUntil'];
function withDates<T extends object>(dto: T): T {
  const out: any = { ...dto };
  for (const k of DATE_FIELDS) {
    if (out[k] === undefined) continue;
    out[k] = out[k] === '' || out[k] === null ? null : new Date(out[k]);
  }
  return out;
}

// The files of a document: only this company's uploads. `attachments` is the
// full set (the first is the main document; [] removes them all); a lone
// documentUrl (older forms) becomes a one-file set.
function withFiles(companyId: string, dto: { attachments?: unknown; documentUrl?: string | null }) {
  const { attachments, documentUrl, ...rest } = dto as any;
  if (attachments !== undefined) {
    const files = billAttachmentUrls(companyId, attachments);
    return { ...rest, attachments: files.length ? files : Prisma.DbNull, documentUrl: files[0] ?? null };
  }
  if (documentUrl !== undefined) {
    const files = documentUrl ? billAttachmentUrls(companyId, [documentUrl]) : [];
    return { ...rest, attachments: files.length ? files : Prisma.DbNull, documentUrl: files[0] ?? null };
  }
  return rest;
}

@Injectable()
export class MemoServiceImpl {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(companyId: string) {
    return this.prisma.memoDocument.findMany({
      where: { companyId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string, companyId: string) {
    return this.prisma.memoDocument.findFirst({ where: { id, companyId, deletedAt: null } });
  }

  async create(dto: CreateMemoDocumentDTO) {
    // title has no real equivalent in the category-based document form the frontend
    // uses — derive a sensible one server-side so the recycle bin still has something
    // meaningful to display, without requiring the frontend to invent a "title" concept.
    const title = dto.title || (dto as any).clientName || (dto as any).vendorName || dto.category || 'Document';
    await assertTaskLink(this.prisma, dto.companyId, (dto as any).referenceId);
    return this.prisma.memoDocument.create({ data: { ...withFiles(dto.companyId, withDates(dto)), title } as any });
  }

  async update(id: string, companyId: string, dto: UpdateMemoDocumentDTO) {
    const existing = await this.prisma.memoDocument.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Document not found');
    await assertTaskLink(this.prisma, existing.companyId, (dto as any).referenceId);
    return this.prisma.memoDocument.update({ where: { id }, data: withFiles(companyId, withDates(dto)) as any });
  }

  async remove(id: string, companyId: string) {
    const existing = await this.prisma.memoDocument.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Document not found');
    return this.prisma.memoDocument.update({ where: { id }, data: { deletedAt: new Date() } });
  }
}
