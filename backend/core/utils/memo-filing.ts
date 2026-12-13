// Papers filed in Memo for you, next to the bill they belong to:
//   Purchase Bills — the vendor's bill uploaded on a purchase (or a fixed asset)
//   Sales Bills    — files attached to a sales bill
//   Supporting Documents — payment proof (QR screenshot, cheque photo…) given
//                    with a payment on one bill ("Paid now" / pay on the bill).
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
export async function billFilesById(db: Pick<Prisma.TransactionClient, 'memoDocument'>, companyId: string, kind: 'purchase' | 'sales', billIds: string[]) {
  const docs = billIds.length ? await db.memoDocument.findMany({
    where: { companyId, category: kind === 'purchase' ? 'purchase_bill' : 'sales_bill', referenceId: { in: billIds }, deletedAt: null },
    select: { referenceId: true, attachments: true, documentUrl: true },
  }) : [];
  const files = new Map<string, string[]>();
  for (const d of docs) {
    const urls = Array.isArray(d.attachments) ? (d.attachments as unknown[]).filter((u): u is string => typeof u === 'string') : d.documentUrl ? [d.documentUrl] : [];
    files.set(d.referenceId!, [...(files.get(d.referenceId!) ?? []), ...urls]);
  }
  return files;
}

// The bill was deleted (to the Recycle Bin) or restored: its papers follow it.
export function binBillMemosTx(tx: Tx, companyId: string, billId: string, deleted: boolean) {
  return tx.memoDocument.updateMany({
    where: { companyId, referenceId: billId, deletedAt: deleted ? null : { not: null } },
    data: { deletedAt: deleted ? new Date() : null },
  });
}
