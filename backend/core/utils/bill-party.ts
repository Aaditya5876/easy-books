import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

interface PartyInput {
  id?: string | null;
  name?: string | null;
  contact?: string | null;
  address?: string | null;
  panVat?: string | null;
}

export interface ResolvedParty {
  id: string | null;
  name: string;
  // The saved party's payment terms (null for a new / unlinked one), the days
  // of CUSTOM terms and the date of a written credit agreement.
  paymentTerms?: string | null;
  creditDays?: number | null;
  creditAgreementDate?: Date | null;
}

const TERMS_SELECT = { id: true, name: true, paymentTerms: true, creditDays: true, creditAgreementDate: true } as const;
type SavedParty = { id: string; name: string; paymentTerms: string | null; creditDays: number | null; creditAgreementDate: Date | null };
const terms = (p: SavedParty) => ({ paymentTerms: p.paymentTerms, creditDays: p.creditDays, creditAgreementDate: p.creditAgreementDate });

// Every bill should belong to its vendor/client record, so their balance and
// statement are complete:
//  1. an id from "Select saved vendor/client" must be this company's;
//  2. otherwise a typed name matching an existing one (any case/spaces) links to it;
//  3. otherwise a new record is created when `createIfMissing` (anyone we owe or
//     who owes us must be tracked) — a fully-paid walk-in sale stays unlinked.
async function resolveParty(
  model: 'vendor' | 'client',
  tx: Tx,
  companyId: string,
  input: PartyInput,
  createIfMissing: boolean,
): Promise<ResolvedParty> {
  const label = model === 'vendor' ? 'Vendor' : 'Client';
  const typedName = (input.name ?? '').trim().replace(/\s+/g, ' ');
  const delegate = (model === 'vendor' ? tx.vendor : tx.client) as unknown as {
    findFirst(args: unknown): Promise<SavedParty | null>;
    create(args: unknown): Promise<{ id: string; name: string }>;
  };

  if (input.id) {
    const found = await delegate.findFirst({ where: { id: input.id, companyId, deletedAt: null }, select: TERMS_SELECT });
    if (!found) throw new BadRequestException(`${label} not found in this company`);
    return { id: found.id, name: typedName || found.name, ...terms(found) };
  }
  if (!typedName) throw new BadRequestException(`${label} name is required`);

  const match = await delegate.findFirst({
    where: { companyId, deletedAt: null, name: { equals: typedName, mode: 'insensitive' } },
    select: TERMS_SELECT,
    orderBy: { createdAt: 'asc' },
  });
  if (match) return { id: match.id, name: match.name, ...terms(match) };
  if (!createIfMissing) return { id: null, name: typedName };

  const created = await delegate.create({
    data: {
      companyId,
      name: typedName,
      phone: input.contact || undefined,
      address: input.address || undefined,
      panVat: input.panVat || undefined,
    },
    select: { id: true, name: true },
  });
  return created;
}

export const resolveVendorTx = (tx: Tx, companyId: string, input: PartyInput) =>
  resolveParty('vendor', tx, companyId, input, true);

export const resolveClientTx = (tx: Tx, companyId: string, input: PartyInput, createIfMissing: boolean) =>
  resolveParty('client', tx, companyId, input, createIfMissing);
