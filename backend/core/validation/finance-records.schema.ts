import { z } from 'zod';

// Input checks for the finance records that took any body as-is: a missing
// date or amount used to reach the database and crash with a 500.

const text = (max = 120) => z.string().trim().min(1).max(max);
const optionalText = (max = 500) => z.string().trim().max(max).optional().nullable();
const date = z.string().refine((v) => !Number.isNaN(Date.parse(v)), { message: 'must be a valid date' });
const money = z.coerce.number().finite().positive();

const nonNegative = z.coerce.number().finite().min(0);

// GIVEN: our bank guarantees us to a client (margin + commission come out of
// our bank account). RECEIVED: a vendor's bank guarantees them to us.
export const CreateBankGuaranteeSchema = z.object({
  direction: z.enum(['GIVEN', 'RECEIVED']).default('GIVEN'),
  kind: z.enum(['BID', 'PERFORMANCE', 'ADVANCE', 'OTHER']).optional().nullable(),
  bgNumber: text(60),
  partyName: text(),
  bankName: optionalText(120), // the issuing bank; for ours, taken from the bank account
  bankAccountId: z.string().uuid().optional().nullable(),
  amount: money,
  marginAmount: nonNegative.optional(),
  commission: nonNegative.optional(),
  issuedDateAd: date,
  expiryDateAd: date,
  purpose: optionalText(),
  notes: optionalText(),
  // The guarantee certificate (photo / PDF).
  attachments: z.unknown().optional(),
}).refine((d) => Date.parse(d.expiryDateAd) >= Date.parse(d.issuedDateAd), {
  message: 'must be on or after the issue date', path: ['expiryDateAd'],
}).refine((d) => (d.marginAmount ?? 0) <= d.amount, {
  message: "can't be more than the guarantee amount", path: ['marginAmount'],
});

// Details that can change while a guarantee is active (never the amount or the company).
export const UpdateBankGuaranteeSchema = z.object({
  bgNumber: text(60).optional(),
  partyName: text().optional(),
  kind: z.enum(['BID', 'PERFORMANCE', 'ADVANCE', 'OTHER']).optional().nullable(),
  purpose: optionalText(),
  notes: optionalText(),
  // Older clients closed a guarantee by setting its status.
  status: z.enum(['RELEASED', 'EXPIRED', 'CLAIMED']).optional(),
  // The certificate: can be added or changed at any time, even after it ends.
  attachments: z.unknown().optional(),
}); // anything else (amount, companyId…) is dropped, never saved

export const ExtendBankGuaranteeSchema = z.object({
  expiryDateAd: date,
  commission: nonNegative.optional(),
});

export const ClaimBankGuaranteeSchema = z.object({
  amount: money,
  dateAd: date.optional(),
  // A guarantee we received: which of our banks the claimed money came into.
  bankAccountId: z.string().uuid().optional().nullable(),
});

export const CreateChequeSchema = z.object({
  chequeNumber: text(40),
  partyName: text(),
  amount: money,
  dateAd: date,
  isReceivable: z.boolean(),
  bankAccountId: z.string().uuid().optional().nullable(),
  referenceType: optionalText(40),
  referenceId: z.string().uuid().optional().nullable(),
  notes: optionalText(),
});

// A fixed asset is bought through a purchase bill: who sold it, VAT, and how
// it was paid (udharo / paid now — the same `payment` as a Purchase bill).
export const CreateFixedAssetSchema = z.object({
  companyId: z.string().uuid().optional(),
  assetName: text(),
  assetCode: optionalText(40),
  category: optionalText(80),
  purchaseDateAd: date,
  cost: money, // before VAT
  isVat: z.boolean().optional(),
  usefulLifeYears: z.coerce.number().int().positive().max(100),
  salvageValue: z.coerce.number().finite().min(0).optional(),
  vendorName: text(),
  vendorId: z.string().uuid().optional().nullable(),
  vendorBillNumber: optionalText(60),
  payment: z.unknown().optional(),
  // The vendor's bill (photo / PDF): kept on the purchase bill and in Memo → Purchase Bills.
  attachments: z.unknown().optional(),
  // Older screens: CASH / BANK = paid now, CREDIT = udharo.
  paymentMethod: z.enum(['CASH', 'BANK', 'CREDIT']).optional(),
  notes: optionalText(),
}).refine((d) => (d.salvageValue ?? 0) < d.cost, { message: 'must be less than the cost', path: ['salvageValue'] });

export const UpdateFixedAssetSchema = z.object({
  assetName: text().optional(),
  assetCode: optionalText(40),
  category: optionalText(80),
  notes: optionalText(),
  usefulLifeYears: z.coerce.number().int().positive().max(100).optional(),
  salvageValue: z.coerce.number().finite().min(0).optional(),
}); // anything else (cost, date, company…) is dropped

export const RunDepreciationSchema = z.object({ asOfDateAd: date });

export const DisposeFixedAssetSchema = z.object({
  disposalDateAd: date,
  disposalAmount: z.coerce.number().finite().min(0), // 0 = scrapped / written off
  isVat: z.boolean().optional(), // sold with VAT (13% on top)
  paymentMethod: z.enum(['CASH', 'BANK_TRANSFER', 'CHEQUE', 'QR', 'BANK']).optional(),
  bankAccountId: z.string().uuid().optional().nullable(),
});
