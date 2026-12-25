import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { adToBs } from '@easy-books/shared';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { parseBillPayment, round2 } from '../../../core/utils/bill-payment';
import { tdsForBillPayment } from '../../../core/utils/tax-input';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import { recordPaymentChequeTx, unsettleBillTx } from '../../../core/utils/cheques';
import { openingPaid } from '../../../core/utils/opening-paid';
import { assertCompanyHas } from '../../../core/utils/plan-features';
import { LedgerPostingService } from './ledger-posting.service';
import { PurchaseServiceImpl } from './purchase.service.impl';
import { SalesServiceImpl } from './sales.service.impl';

type Tx = Prisma.TransactionClient;
type Kind = 'VENDOR' | 'CLIENT';
const OPENING = 'OPENING';
const EPS = 0.005;

export interface OutstandingItem {
  id: string; // bill id, or 'OPENING'
  number: string | null;
  dateAd: Date | null;
  dateBs: string | null;
  total: number;
  due: number; // cash still to pay / receive (TDS kept back already taken off)
  tds: number; // TDS still to keep back on it (goes to IRD)
  // A VAT purchase: the last day to pay it in full and keep the input VAT
  // credit (VAT Act s.17(9)); null when none, or the credit is already lost.
  vatCreditDeadline?: Date | null;
}

// Money paid to a vendor / received from a client from the Transactions page
// ("Purchase Account" / "Sales Account"). One payment is spread over what is
// owed — the opening balance first, then bills oldest first — or over the
// bills the user ticked. Each part is a normal bill payment (same TDS, ledger
// and status rules as Purchase → Record Payment); the part for the opening
// balance is a payment with no bill. The parts share a groupId, one cheque and
// one receipt document (Memo → Supporting Documents). Paying more than is owed
// is refused (no advances).
@Injectable()
export class PartyPaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly purchases: PurchaseServiceImpl,
    private readonly sales: SalesServiceImpl,
  ) {}

  async outstanding(companyId: string, kind: unknown, partyId: unknown) {
    const k = parseKind(kind);
    if (typeof partyId !== 'string' || !partyId) throw new BadRequestException(k === 'VENDOR' ? 'Choose a vendor' : 'Choose a client');
    const party = await this.party(this.prisma, companyId, k, partyId);
    const items = await this.owed(this.prisma, companyId, k, party);
    return {
      kind: k, party: { id: party.id, name: party.name }, items,
      totalDue: round2(items.reduce((s, i) => s + i.due, 0)),
      totalTds: round2(items.reduce((s, i) => s + i.tds, 0)),
    };
  }

  async create(companyId: string, body: Record<string, unknown>) {
    const kind = parseKind(body.kind);
    if (typeof body.partyId !== 'string' || !body.partyId) throw new BadRequestException(kind === 'VENDOR' ? 'Choose a vendor' : 'Choose a client');
    const partyId = body.partyId;
    const payment = parseBillPayment(body);
    const attachments = billAttachmentUrls(companyId, body.attachments);
    const picked = parseAllocations(body.allocations);

    return this.prisma.$transaction(async (tx) => {
      // Lock the party first: two payments to the same party wait for each other,
      // so the opening balance can't be paid twice.
      const party = await this.party(tx, companyId, kind, partyId, true);
      const owed = await this.owed(tx, companyId, kind, party);
      const plan = allocate(owed, payment.amount, picked, kind, party.name);
      // One bill (or the opening balance) at a time is in every plan; one
      // payment across several is a Standard feature.
      if (plan.length > 1) await assertCompanyHas(tx, companyId, 'FEATURE_PARTY_PAYMENTS');
      const groupId = randomUUID();

      // Which bank (customer's cheque: decided when it is deposited).
      const bankAccountId = kind === 'CLIENT' && payment.paymentMethod === 'CHEQUE' && !payment.bankAccountId
        ? null
        : await this.ledgerPosting.resolveBankAccountIdTx(tx, companyId, payment.bankAccountId, payment.paymentMethod);

      const created: { id: string }[] = [];
      for (const part of plan) {
        const p = { ...payment, amount: part.amount, bankAccountId: bankAccountId ?? undefined, attachments };
        if (part.id === OPENING) {
          const row = await tx.payment.create({
            data: {
              companyId, ...(kind === 'VENDOR' ? { vendorId: party.id } : { clientId: party.id }), groupId,
              amount: part.amount, tdsAmount: 0, paymentMethod: payment.paymentMethod, referenceNumber: payment.referenceNumber,
              bankAccountId, dateAd: payment.dateAd, dateBs: adToBs(payment.dateAd), notes: payment.notes,
              ...(attachments.length ? { attachments } : {}),
            },
          });
          if (kind === 'VENDOR') await this.ledgerPosting.postPaymentMade(companyId, row.id, tx);
          else await this.ledgerPosting.postPaymentReceived(companyId, row.id, tx);
          created.push(row);
        } else {
          created.push(kind === 'VENDOR'
            ? await this.purchases.applyPaymentTx(tx, companyId, part.id, p, { groupId, skipCheque: true })
            : await this.sales.applyPaymentTx(tx, companyId, part.id, p, { groupId, skipCheque: true }));
        }
      }

      const what = plan.map((x) => x.number ?? 'Opening balance').join(', ');
      // One cheque for the whole payment; a bounce undoes every part (undoChequePaymentsTx).
      if (payment.paymentMethod === 'CHEQUE') {
        await recordPaymentChequeTx(tx, companyId, {
          paymentId: created[0].id, received: kind === 'CLIENT', chequeNumber: payment.referenceNumber!, partyName: party.name,
          amount: payment.amount, chequeDate: payment.chequeDate ?? payment.dateAd, issueDate: payment.dateAd, bankAccountId,
          referenceType: 'PARTY_PAYMENT', referenceId: groupId, billNumber: what,
        });
      }

      // The receipt photos: Memo → Supporting Documents (Receipt).
      if (attachments.length) {
        await tx.memoDocument.create({
          data: {
            companyId, category: 'supporting_doc', docType: 'receipt', referenceId: groupId,
            dateAd: payment.dateAd, dateBs: adToBs(payment.dateAd),
            title: `${kind === 'VENDOR' ? 'Payment to' : 'Payment from'} ${party.name} — NPR ${payment.amount.toLocaleString('en-IN')}`,
            linkedReference: what.slice(0, 190),
            description: `${kind === 'VENDOR' ? 'Paid to' : 'Received from'} ${party.name}${payment.notes ? ` — ${payment.notes}` : ''}`,
            amount: payment.amount,
            ...(kind === 'VENDOR' ? { vendorName: party.name } : { clientName: party.name }),
            documentUrl: attachments[0], attachments,
          },
        });
      }

      return this.groupTx(tx, companyId, groupId);
    }, { timeout: 20000 });
  }

  // Payments made from Transactions, newest first — one row per payment (its parts together).
  async list(companyId: string) {
    const rows = await this.prisma.payment.findMany({
      where: { companyId, groupId: { not: null } },
      orderBy: [{ dateAd: 'desc' }, { createdAt: 'desc' }],
      take: 2000,
      include: paymentInclude,
    });
    const groups = new Map<string, typeof rows>();
    for (const r of rows) groups.set(r.groupId!, [...(groups.get(r.groupId!) ?? []), r]);
    const docs = await this.prisma.memoDocument.findMany({
      where: { companyId, category: 'supporting_doc', referenceId: { in: [...groups.keys()] }, deletedAt: null },
      select: { referenceId: true, attachments: true },
    });
    const docBy = new Map(docs.map((d) => [d.referenceId, d.attachments]));
    const grouped = [...groups.entries()].map(([groupId, parts]) => ({ ...summarise(groupId, parts, docBy.get(groupId)), fromBill: false }));
    // Money paid on the bill itself ("Paid now" on Purchase / Sales, or an older
    // Record Payment): shown too, so Transactions lists all money in and out.
    // Deleting one is done on its bill, not here.
    const onBills = await this.prisma.payment.findMany({
      where: { companyId, groupId: null, OR: [{ purchaseOrderId: { not: null } }, { salesOrderId: { not: null } }] },
      orderBy: [{ dateAd: 'desc' }, { createdAt: 'desc' }],
      take: 2000,
      include: paymentInclude,
    });
    const single = onBills.map((p) => ({ ...summarise(p.id, [p], p.attachments), fromBill: true }));
    return [...grouped, ...single].sort((a, b) => +new Date(b.dateAd) - +new Date(a.dateAd));
  }

  // Delete a payment made by mistake: every part comes off its bill (or the
  // opening balance), its ledger entries are removed, and its cheque and
  // receipt go too. A cheque already deposited / cleared, or one that bounced,
  // stays on record.
  async remove(companyId: string, groupId: string) {
    return this.prisma.$transaction(async (tx) => {
      const parts = await tx.payment.findMany({ where: { companyId, groupId }, include: { cheque: true }, orderBy: { createdAt: 'asc' } });
      if (!parts.length) throw new NotFoundException('Payment not found');
      const cheque = parts.find((p) => p.cheque)?.cheque;
      if (parts.some((p) => p.voidedAt)) throw new BadRequestException('This payment was undone when its cheque bounced or was cancelled; it stays on record');
      if (cheque && cheque.status !== 'ISSUED') throw new BadRequestException(`Cheque #${cheque.chequeNumber} is already ${cheque.status.toLowerCase()} — it can't be deleted`);
      const first = parts[0];
      const vendorId = first.vendorId ?? (first.purchaseOrderId ? (await tx.purchaseOrder.findUnique({ where: { id: first.purchaseOrderId }, select: { vendorId: true } }))?.vendorId : null);
      const clientId = first.clientId ?? (first.salesOrderId ? (await tx.salesOrder.findUnique({ where: { id: first.salesOrderId }, select: { clientId: true } }))?.clientId : null);
      if (vendorId) await tx.vendor.update({ where: { id: vendorId }, data: { updatedAt: new Date() } });
      if (clientId) await tx.client.update({ where: { id: clientId }, data: { updatedAt: new Date() } });

      for (const p of parts) {
        await this.ledgerPosting.reverseEntriesTx(tx, companyId, 'PAYMENT', p.id);
        await unsettleBillTx(tx, p);
      }
      if (cheque) await tx.cheque.delete({ where: { id: cheque.id } });
      await tx.payment.deleteMany({ where: { companyId, groupId } });
      await tx.memoDocument.updateMany({ where: { companyId, category: 'supporting_doc', referenceId: groupId, deletedAt: null }, data: { deletedAt: new Date() } });
      return { deleted: parts.length };
    });
  }

  private async groupTx(tx: Tx, companyId: string, groupId: string) {
    const parts = await tx.payment.findMany({ where: { companyId, groupId }, include: paymentInclude, orderBy: { createdAt: 'asc' } });
    const doc = await tx.memoDocument.findFirst({ where: { companyId, category: 'supporting_doc', referenceId: groupId, deletedAt: null }, select: { attachments: true } });
    return summarise(groupId, parts, doc?.attachments);
  }

  private async party(db: Tx | PrismaService, companyId: string, kind: Kind, id: string, lock = false) {
    const where = { id, companyId, deletedAt: null };
    const select = { id: true, name: true, openingBalance: true };
    const found = kind === 'VENDOR' ? await db.vendor.findFirst({ where, select }) : await db.client.findFirst({ where, select });
    if (!found) throw new NotFoundException(kind === 'VENDOR' ? 'Vendor not found' : 'Client not found');
    if (lock) {
      if (kind === 'VENDOR') await (db as Tx).vendor.update({ where: { id }, data: { updatedAt: new Date() } });
      else await (db as Tx).client.update({ where: { id }, data: { updatedAt: new Date() } });
    }
    return found;
  }

  // What is still owed: the opening balance not yet paid, then unpaid bills oldest first.
  private async owed(db: Tx | PrismaService, companyId: string, kind: Kind, party: { id: string; openingBalance: unknown }): Promise<OutstandingItem[]> {
    const openingLeft = round2(Number(party.openingBalance ?? 0) - await openingPaid(db, companyId, kind, party.id));
    const select = { id: true, dateAd: true, dateBs: true, createdAt: true, totalAmount: true, vatAmount: true, tdsRate: true, paidAmount: true, tdsWithheld: true, returnedAmount: true, returnedVat: true } as const;
    const where = { companyId, deletedAt: null, status: { in: ['PENDING', 'PARTIALLY_PAID'] as any } };
    const order = [{ dateAd: 'asc' as const }, { createdAt: 'asc' as const }];
    const bills = kind === 'VENDOR'
      ? (await db.purchaseOrder.findMany({ where: { ...where, vendorId: party.id }, select: { ...select, orderNumber: true, vatCreditDeadline: true, vatCreditReversedAt: true }, orderBy: order }))
        .map((b) => ({ ...b, number: b.orderNumber, vatCreditDeadline: b.vatCreditReversedAt ? null : b.vatCreditDeadline }))
      : (await db.salesOrder.findMany({ where: { ...where, clientId: party.id }, select: { ...select, invoiceNumber: true }, orderBy: order })).map((b) => ({ ...b, number: b.invoiceNumber }));
    return [
      ...(openingLeft > EPS ? [{ id: OPENING, number: null, dateAd: null, dateBs: null, total: round2(Number(party.openingBalance)), due: openingLeft, tds: 0 }] : []),
      ...bills
        .map((b) => {
          const due = tdsForBillPayment(b, 0).netDue;
          const left = round2(Number(b.totalAmount) - Number(b.returnedAmount ?? 0) - Number(b.paidAmount));
          const deadline = 'vatCreditDeadline' in b ? b.vatCreditDeadline : undefined;
          return {
            id: b.id, number: b.number, dateAd: b.dateAd, dateBs: b.dateBs, total: round2(Number(b.totalAmount)), due, tds: Math.max(0, round2(left - due)),
            ...(deadline !== undefined ? { vatCreditDeadline: deadline } : {}),
          };
        })
        .filter((b) => b.due > EPS),
    ];
  }
}

const paymentInclude = {
  cheque: { select: { id: true, chequeNumber: true, status: true } },
  purchaseOrder: { select: { orderNumber: true, vendorId: true, vendorName: true } },
  salesOrder: { select: { invoiceNumber: true, clientId: true, clientName: true } },
  vendor: { select: { id: true, name: true } },
  client: { select: { id: true, name: true } },
  bankAccount: { select: { id: true, bankName: true, accountNumber: true } },
} satisfies Prisma.PaymentInclude;

type PartRow = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

function summarise(groupId: string, rows: PartRow[], attachments: unknown) {
  // Opening balance first, then the bills (all parts share one createdAt — same transaction).
  const label = (p: PartRow) => p.purchaseOrder?.orderNumber ?? p.salesOrder?.invoiceNumber ?? '';
  const parts = [...rows].sort((a, b) => label(a).localeCompare(label(b), undefined, { numeric: true }));
  const first = parts[0];
  const kind: Kind = first.purchaseOrderId || first.vendorId ? 'VENDOR' : 'CLIENT';
  const partyId = first.purchaseOrder?.vendorId ?? first.vendorId ?? first.salesOrder?.clientId ?? first.clientId;
  const partyName = first.vendor?.name ?? first.client?.name ?? first.purchaseOrder?.vendorName ?? first.salesOrder?.clientName ?? '';
  const cheque = parts.find((p) => p.cheque)?.cheque ?? null;
  return {
    groupId, kind, partyId, partyName,
    dateAd: first.dateAd, dateBs: first.dateBs,
    amount: round2(parts.reduce((s, p) => s + Number(p.amount), 0)),
    tdsAmount: round2(parts.reduce((s, p) => s + Number(p.tdsAmount), 0)),
    paymentMethod: first.paymentMethod, referenceNumber: first.referenceNumber, notes: first.notes,
    bankAccount: first.bankAccount,
    cheque,
    voided: parts.some((p) => p.voidedAt),
    parts: parts.map((p) => ({
      id: p.id, billId: p.purchaseOrderId ?? p.salesOrderId ?? OPENING,
      number: p.purchaseOrder?.orderNumber ?? p.salesOrder?.invoiceNumber ?? null,
      amount: Number(p.amount), tdsAmount: Number(p.tdsAmount),
    })),
    attachments: Array.isArray(attachments) && attachments.length ? attachments : (Array.isArray(first.attachments) ? first.attachments : []),
  };
}

function parseKind(raw: unknown): Kind {
  if (raw === 'VENDOR' || raw === 'CLIENT') return raw;
  throw new BadRequestException('kind must be VENDOR or CLIENT');
}

function parseAllocations(raw: unknown): { id: string; amount: number }[] | null {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 200) throw new BadRequestException('Choose the bills this payment is for');
  const seen = new Set<string>();
  return raw.map((a) => {
    const id = (a as { billId?: unknown })?.billId;
    const amount = Number((a as { amount?: unknown })?.amount);
    if (typeof id !== 'string' || !id) throw new BadRequestException('Each part needs a bill');
    if (seen.has(id)) throw new BadRequestException('A bill is listed twice');
    seen.add(id);
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('Each bill needs an amount more than 0');
    return { id, amount: round2(amount) };
  });
}

// Spread `amount` over what is owed. Ticked bills: each must still be owed and
// get no more than its due, and the parts must add up to the amount.
// Otherwise: opening balance first, then the oldest bill.
export function allocate(owed: OutstandingItem[], amount: number, picked: { id: string; amount: number }[] | null, kind: Kind, partyName: string) {
  const totalDue = round2(owed.reduce((s, i) => s + i.due, 0));
  const who = kind === 'VENDOR' ? `to ${partyName}` : `from ${partyName}`;
  if (totalDue <= EPS) throw new BadRequestException(kind === 'VENDOR' ? `Nothing is owed to ${partyName}` : `${partyName} owes nothing`);
  if (amount > totalDue + EPS) {
    throw new BadRequestException(`NPR ${amount.toLocaleString('en-IN')} is more than is owed ${who} (NPR ${totalDue.toLocaleString('en-IN')}). Advance payments are not recorded here.`);
  }
  if (picked) {
    const byId = new Map(owed.map((o) => [o.id, o]));
    const plan = picked.map((p) => {
      const o = byId.get(p.id);
      if (!o) throw new BadRequestException('A chosen bill is not owed (already paid, or not this party\'s)');
      if (p.amount > o.due + EPS) throw new BadRequestException(`${o.number ?? 'Opening balance'}: NPR ${p.amount.toLocaleString('en-IN')} is more than its due (NPR ${o.due.toLocaleString('en-IN')})`);
      return { id: o.id, number: o.number, amount: p.amount };
    });
    const sum = round2(plan.reduce((s, p) => s + p.amount, 0));
    if (Math.abs(sum - amount) > EPS) throw new BadRequestException(`The bills add up to NPR ${sum.toLocaleString('en-IN')}, not the amount NPR ${amount.toLocaleString('en-IN')}`);
    return plan;
  }
  const plan: { id: string; number: string | null; amount: number }[] = [];
  let left = amount;
  for (const o of owed) {
    if (left <= EPS) break;
    const take = round2(Math.min(left, o.due));
    plan.push({ id: o.id, number: o.number, amount: take });
    left = round2(left - take);
  }
  return plan;
}
