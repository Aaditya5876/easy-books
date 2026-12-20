// Papers filed in Memo for you, next to the bill they belong to:
//   Purchase Bills — the vendor's bill uploaded on a purchase (or a fixed asset)
//   Sales Bills    — files attached to a sales bill
//   Supporting Documents — payment proof (QR screenshot, cheque photo…) given
//                    with a payment on one bill ("Paid now" / pay on the bill),
//                    a bank guarantee's certificate, a client's / vendor's
//                    papers, a cheque's photo.
//   Quotations     — every quotation (with its files, if any).
// Employees' and leave papers are private: kept on their record, never here.
// Each keeps the bill's id in referenceId, so deleting the bill takes its
// papers to the Recycle Bin too, and restoring the bill brings them back.
import { Prisma } from '@prisma/client';
import { adToBs } from '@easy-books/shared';

type Tx = Prisma.TransactionClient;

const npr = (v: number) => `NPR ${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export function fileBillMemoTx(tx: Tx, companyId: string, kind: 'purchase' | 'sales', bill: {
  id: string; number: string; partyName: string; partyContact?: string | null; partyPan?: string | null;
  amount: number; dateAd: Date; dateBs?: string | null; vendorBillNumber?: string | null; assetName?: string | null;
}, attachments: string[]) {
  if (!attachments.length) return null;
  const isPurchase = kind === 'purchase';
  const title = bill.assetName
    ? `Fixed asset - ${bill.assetName} - ${bill.partyName} - ${bill.number}`
    : `${isPurchase ? 'Purchase Bill' : 'Sales Bill'} - ${bill.partyName} - ${bill.number}`;
  return tx.memoDocument.create({
    data: {
      companyId, category: isPurchase ? 'purchase_bill' : 'sales_bill', referenceId: bill.id,
      dateAd: bill.dateAd, dateBs: bill.dateBs ?? adToBs(bill.dateAd), title,
      // The bill number people know (ours, plus the vendor's own number on a purchase).
      linkedReference: (bill.vendorBillNumber ? `${bill.number} · vendor bill ${bill.vendorBillNumber}` : bill.number).slice(0, 190),
      amount: bill.amount,
      ...(isPurchase
        ? { vendorName: bill.partyName, vendorContact: bill.partyContact ?? null, vendorPan: bill.partyPan ?? null }
        : { clientName: bill.partyName, clientContact: bill.partyContact ?? null }),
      documentUrl: attachments[0], attachments,
    },
  });
}

export function filePaymentProofMemoTx(tx: Tx, companyId: string, kind: 'purchase' | 'sales', p: {
  billId: string; billNumber: string; partyName: string; amount: number; dateAd: Date; notes?: string | null;
}, attachments: string[]) {
  if (!attachments.length) return null;
  const isPurchase = kind === 'purchase';
  return tx.memoDocument.create({
    data: {
      companyId, category: 'supporting_doc', docType: 'receipt', referenceId: p.billId,
      dateAd: p.dateAd, dateBs: adToBs(p.dateAd),
      title: `${isPurchase ? 'Payment to' : 'Payment from'} ${p.partyName} — ${npr(p.amount)}`,
      linkedReference: p.billNumber.slice(0, 190),
      description: `${isPurchase ? 'Paid to' : 'Received from'} ${p.partyName}${p.notes ? ` — ${p.notes}` : ''}`,
      amount: p.amount,
      ...(isPurchase ? { vendorName: p.partyName } : { clientName: p.partyName }),
      documentUrl: attachments[0], attachments,
    },
  });
}

// A bank guarantee's certificate: Memo → Supporting Documents (Certificate).
// Changing the certificate later replaces its Memo entry.
export async function fileGuaranteeMemoTx(tx: Tx, companyId: string, bg: {
  id: string; bgNumber: string; partyName: string; direction: string; amount: number; issuedDateAd: Date; purpose?: string | null;
}, attachments: string[]) {
  await tx.memoDocument.updateMany({ where: { companyId, category: 'supporting_doc', referenceId: bg.id, deletedAt: null }, data: { deletedAt: new Date() } });
  if (!attachments.length) return null;
  const given = bg.direction === 'GIVEN';
  return tx.memoDocument.create({
    data: {
      companyId, category: 'supporting_doc', docType: 'certificate', referenceId: bg.id,
      dateAd: bg.issuedDateAd, dateBs: adToBs(bg.issuedDateAd),
      title: `Bank guarantee ${bg.bgNumber} — ${bg.partyName}`,
      linkedReference: `BG ${bg.bgNumber}`.slice(0, 190),
      description: `${given ? 'Given to' : 'Received from'} ${bg.partyName} — ${npr(bg.amount)}${bg.purpose ? ` — ${bg.purpose}` : ''}`,
      amount: bg.amount,
      ...(given ? { clientName: bg.partyName } : { vendorName: bg.partyName }),
      documentUrl: attachments[0], attachments,
    },
  });
}

// The files filed for each bill (Purchase / Sales Bills in Memo), for the 📎
// on the bill lists: bill id → file urls.
export function billFilesById(db: Db, companyId: string, kind: 'purchase' | 'sales', billIds: string[]) {
  return filesByReference(db, companyId, { category: kind === 'purchase' ? 'purchase_bill' : 'sales_bill' }, billIds);
}

type Db = Pick<Prisma.TransactionClient, 'memoDocument'>;

// A Memo entry's files: its attachments, or the one documentUrl older entries have.
export function memoFiles(d: { attachments: unknown; documentUrl?: string | null }): string[] {
  if (Array.isArray(d.attachments)) return (d.attachments as unknown[]).filter((u): u is string => typeof u === 'string');
  return d.documentUrl ? [d.documentUrl] : [];
}

// The files filed in Memo for each record (a bill, a quotation, a client…):
// record id → file urls, for the 📎 on its list.
export async function filesByReference(db: Db, companyId: string, where: { category: string; docType?: string }, ids: string[]) {
  const docs = ids.length ? await db.memoDocument.findMany({
    where: { companyId, ...where, referenceId: { in: ids }, deletedAt: null },
    select: { referenceId: true, attachments: true, documentUrl: true },
    orderBy: { createdAt: 'asc' },
  }) : [];
  const files = new Map<string, string[]>();
  for (const d of docs) files.set(d.referenceId!, [...(files.get(d.referenceId!) ?? []), ...memoFiles(d)]);
  return files;
}

// A record's one Memo entry (a quotation; a client's or vendor's papers; a
// cheque photo), created or brought up to date with the record.
//   files undefined → the files stay as they are; [] → removed
//   keepWithoutFiles → the entry stays without files (a quotation is always
//                      listed); otherwise no files = no entry (it goes to the bin)
//   onCreate         → set only when the entry is made (e.g. the day it was filed)
type MemoFields = Partial<Omit<Prisma.MemoDocumentUncheckedCreateInput, 'companyId' | 'category' | 'docType' | 'referenceId' | 'attachments' | 'documentUrl'>>;
export async function syncRecordMemoTx(tx: Tx, companyId: string, key: { category: string; docType?: string; referenceId: string },
  fields: MemoFields, files: string[] | undefined, opts: { keepWithoutFiles?: boolean; onCreate?: MemoFields } = {}) {
  const keepWithoutFiles = !!opts.keepWithoutFiles;
  const existing = await tx.memoDocument.findFirst({
    where: { companyId, category: key.category, ...(key.docType ? { docType: key.docType } : {}), referenceId: key.referenceId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
  });
  const kept = files ?? (existing ? memoFiles(existing) : []);
  if (!kept.length && !keepWithoutFiles) {
    if (existing) await tx.memoDocument.update({ where: { id: existing.id }, data: { deletedAt: new Date() } });
    return null;
  }
  const fileData = files === undefined ? {} : files.length
    ? { attachments: files, documentUrl: files[0] }
    : { attachments: Prisma.DbNull, documentUrl: null };
  if (existing) return tx.memoDocument.update({ where: { id: existing.id }, data: { ...fields, ...fileData } });
  return tx.memoDocument.create({
    data: {
      companyId, category: key.category, docType: key.docType ?? null, referenceId: key.referenceId,
      dateAd: new Date(), ...opts.onCreate, ...fields,
      ...(kept.length ? { attachments: kept, documentUrl: kept[0] } : {}),
    },
  });
}

// A quotation's remark as Memo → Quotations shows it.
export const QUOTATION_MEMO_STATUS: Record<string, string> = {
  QUOTED: 'Quoted', WORK_DONE: 'Work-done', CANCELLED: 'Cancelled', REVISED: 'Revised', BILLED: 'Billed',
};

// Every quotation is listed in Memo → Quotations (with its files, if any):
// number, client, amount, validity and its status follow the quotation.
export function syncQuotationMemoTx(tx: Tx, q: {
  id: string; companyId: string; quotationNumber: string; clientName: string; clientContact?: string | null; clientAddress?: string | null;
  dateAd: Date; dateBs?: string | null; validUntil?: Date | null; description?: string | null; totalAmount: Prisma.Decimal | number; remark: string;
}, files?: string[]) {
  return syncRecordMemoTx(tx, q.companyId, { category: 'quotation', referenceId: q.id }, {
    title: `Quotation - ${q.clientName} - ${q.quotationNumber}`.slice(0, 190),
    linkedReference: q.quotationNumber.slice(0, 190),
    dateAd: q.dateAd, dateBs: q.dateBs ?? adToBs(q.dateAd), validUntil: q.validUntil ?? null,
    clientName: q.clientName, clientContact: q.clientContact ?? null, clientAddress: q.clientAddress ?? null,
    description: q.description ?? null, amount: Number(q.totalAmount),
    status: QUOTATION_MEMO_STATUS[q.remark] ?? 'Quoted',
  }, files, { keepWithoutFiles: true });
}

// Quotations whose remark just changed outside the quotation form (billed,
// or open again because the bill was deleted / restored): Memo follows.
export async function resyncQuotationMemosTx(tx: Tx, companyId: string, quotationIds: string[]) {
  if (!quotationIds.length) return;
  const quotes = await tx.quotation.findMany({ where: { companyId, id: { in: quotationIds } } });
  for (const q of quotes) await syncQuotationMemoTx(tx, q);
}

// A client's or vendor's papers (PAN/VAT certificate, agreement…):
// Memo → Supporting Documents. No papers, no entry.
export function syncPartyPapersMemoTx(tx: Tx, companyId: string, kind: 'client' | 'vendor', party: { id: string; name: string; phone?: string | null; panVat?: string | null },
  files?: string[]) {
  const isClient = kind === 'client';
  return syncRecordMemoTx(tx, companyId, { category: 'supporting_doc', docType: 'party', referenceId: party.id }, {
    title: `${isClient ? 'Client' : 'Vendor'} papers - ${party.name}`.slice(0, 190),
    linkedReference: party.panVat ? `PAN/VAT ${party.panVat}`.slice(0, 190) : null,
    description: `${isClient ? 'Client' : 'Vendor'}: ${party.name}`,
    ...(isClient
      ? { clientName: party.name, clientContact: party.phone ?? null }
      : { vendorName: party.name, vendorContact: party.phone ?? null, vendorPan: party.panVat ?? null }),
  }, files, { onCreate: { dateAd: new Date(), dateBs: adToBs(new Date()) } });
}

// A photo of a cheque: Memo → Supporting Documents (Cheque). No photo, no entry.
export function syncChequeMemoTx(tx: Tx, companyId: string, c: {
  id: string; chequeNumber: string; partyName: string; amount: Prisma.Decimal | number; dateAd: Date; isReceivable: boolean;
}, files: string[]) {
  return syncRecordMemoTx(tx, companyId, { category: 'supporting_doc', docType: 'cheque', referenceId: c.id }, {
    title: `Cheque ${c.chequeNumber} - ${c.isReceivable ? 'from' : 'to'} ${c.partyName} - ${npr(Number(c.amount))}`.slice(0, 190),
    linkedReference: `Cheque ${c.chequeNumber}`.slice(0, 190),
    description: `${c.isReceivable ? 'Received from' : 'Given to'} ${c.partyName}`,
    amount: Number(c.amount), dateAd: c.dateAd, dateBs: adToBs(c.dateAd),
    ...(c.isReceivable ? { clientName: c.partyName } : { vendorName: c.partyName }),
  }, files);
}

// The bill was deleted (to the Recycle Bin) or restored: its papers follow it.
export function binBillMemosTx(tx: Tx, companyId: string, billId: string, deleted: boolean) {
  return tx.memoDocument.updateMany({
    where: { companyId, referenceId: billId, deletedAt: deleted ? null : { not: null } },
    data: { deletedAt: deleted ? new Date() : null },
  });
}
