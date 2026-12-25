import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CREDIT_DAYS_MAX, CREDIT_DAYS_MIN, vatCreditDeadline } from '@easy-books/shared';

type Tx = Prisma.TransactionClient;

interface TermsInput {
  paymentTerms?: string | null;
  creditDays?: number | null;
  creditAgreementDate?: Date | null;
}

// A vendor / client's credit terms as they will be saved. CUSTOM terms need
// the agreed number of days (from this request or what is saved); any other
// terms drop them, so a stale number never comes back if CUSTOM is picked
// again later without days. Keys the request did not send stay unsent.
export function normalizeCreditTerms<T extends TermsInput>(dto: T, saved?: TermsInput | null): T {
  const terms = dto.paymentTerms !== undefined ? dto.paymentTerms : saved?.paymentTerms ?? null;
  if (terms === 'CUSTOM') {
    const days = dto.creditDays !== undefined ? dto.creditDays : saved?.creditDays ?? null;
    if (days === null || days === undefined) {
      throw new BadRequestException(`Custom credit terms need the number of days agreed (${CREDIT_DAYS_MIN}–${CREDIT_DAYS_MAX})`);
    }
    return { ...dto, creditDays: days };
  }
  if (dto.paymentTerms !== undefined || dto.creditDays !== undefined) return { ...dto, creditDays: null };
  return dto;
}

// The vendor's terms or agreement changed: the VAT claim deadline of each of
// its bills still open to the 180-day rule (not yet reversed, not cancelled)
// is worked out again from the bill date. A changed deadline starts its
// reminders over.
export async function refreshVatCreditDeadlinesTx(
  tx: Tx,
  companyId: string,
  vendor: { id: string; paymentTerms: string | null; creditDays: number | null; creditAgreementDate: Date | null },
): Promise<number> {
  const bills = await tx.purchaseOrder.findMany({
    where: { companyId, vendorId: vendor.id, deletedAt: null, vatCreditDeadline: { not: null }, vatCreditReversedAt: null },
    select: { id: true, dateAd: true, vatAmount: true, vatCreditDeadline: true },
  });
  let changed = 0;
  for (const b of bills) {
    const next = vatCreditDeadline({
      billDate: b.dateAd,
      vatAmount: Number(b.vatAmount),
      agreement: { date: vendor.creditAgreementDate, paymentTerms: vendor.paymentTerms, creditDays: vendor.creditDays },
    });
    if (next?.getTime() === b.vatCreditDeadline?.getTime()) continue;
    await tx.purchaseOrder.update({ where: { id: b.id }, data: { vatCreditDeadline: next, vatCreditReminder: null } });
    changed++;
  }
  return changed;
}
