import { BadRequestException } from '@nestjs/common';

// VAT Act s.29(1)(छ२) (Finance Ordinance 2083): billing software that can
// delete or alter a bill costs the business Rs 5 lakh. Once saved, what is
// printed on a bill — the party, their PAN / address / contact, the date, the
// vendor's bill number — never changes. A mistake is fixed by cancelling the
// bill (it stays on record) and issuing a new one, or by a credit / debit note.

export const LOCKED_SALE_FIELDS = ['clientId', 'clientName', 'clientContact', 'clientAddress', 'clientPanVat', 'dateAd'] as const;
export const LOCKED_PURCHASE_FIELDS = ['vendorId', 'vendorName', 'vendorContact', 'vendorAddress', 'vendorPanVat', 'vendorBillNumber', 'dateAd'] as const;
// Fillable while empty (typed in when the vendor's paper bill arrives), locked once set.
export const FILL_ONCE_PURCHASE_FIELDS = ['vendorBillNumber'] as const;

export const LOCKED_MESSAGE = "An issued bill can't be changed — cancel it and issue a new one (or use a credit / debit note)";

const day = (v: unknown): string | null => {
  if (v === undefined || v === null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString().slice(0, 10);
};
const text = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};

// Refuses a request that would change a locked field. Sending a field back
// with the value it already has (a whole form) is fine. `fillOnce` fields may
// be filled in while still empty (the vendor's paper bill arrives later), but
// never changed once set.
export function assertUnlockedEdit(
  stored: Record<string, unknown>, data: Record<string, unknown> | null | undefined,
  fields: readonly string[], fillOnce: readonly string[] = [],
) {
  if (!data) return;
  for (const f of fields) {
    if (data[f] === undefined) continue;
    const same = f === 'dateAd' ? day(data[f]) === day(stored[f]) : text(data[f]) === text(stored[f]);
    if (same) continue;
    if (fillOnce.includes(f) && text(stored[f]) === null) continue;
    throw new BadRequestException(LOCKED_MESSAGE);
  }
}

// Why a bill / note is cancelled: required, kept on the record.
export function parseCancelReason(raw: unknown): string {
  const reason = typeof raw === 'string' ? raw.trim() : '';
  if (!reason) throw new BadRequestException('Give the reason for cancelling');
  if (reason.length > 300) throw new BadRequestException('Reason is too long (max 300 characters)');
  return reason;
}
