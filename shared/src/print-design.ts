import { z } from 'zod';

// How a company's printed invoices and quotations look (Templates page).
// Only the look: the items, numbers, dates, PAN and VAT always come from the
// saved bill / quotation and always print (IRD needs them on a tax invoice).
export const PrintDesignSchema = z.object({
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colour like #1f3a8a').default('#111827'),
  showLogo: z.boolean().default(true),
  headerNote: z.string().trim().max(200).default(''), // under the company name, e.g. "Authorised dealer of …"
  invoiceTerms: z.string().trim().max(1000).default(''),
  quotationTerms: z.string().trim().max(1000).default(''),
  bankDetails: z.string().trim().max(500).default(''), // "Pay to: Nabil Bank, A/c …"
  footerNote: z.string().trim().max(300).default(''), // "Thank you for your business"
  showSignature: z.boolean().default(true),
  signatureLabel: z.string().trim().max(60).default('Authorised signature'),
  showDiscountColumn: z.boolean().default(true),
});

export type PrintDesign = z.infer<typeof PrintDesignSchema>;

export const DEFAULT_PRINT_DESIGN: PrintDesign = PrintDesignSchema.parse({});

// A stored design (maybe from an older version, maybe partly invalid) → a full,
// valid one: anything missing or wrong falls back to the default.
export function printDesignOf(stored: unknown): PrintDesign {
  const raw = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {};
  const out: Record<string, unknown> = { ...DEFAULT_PRINT_DESIGN };
  for (const key of Object.keys(DEFAULT_PRINT_DESIGN)) {
    const one = (PrintDesignSchema.shape as Record<string, z.ZodTypeAny>)[key].safeParse(raw[key]);
    if (raw[key] !== undefined && one.success) out[key] = one.data;
  }
  return out as PrintDesign;
}
