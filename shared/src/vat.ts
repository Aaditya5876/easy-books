import { VAT_RATE } from './types/common';

// VAT on a bill (VAT Act 2052: 13% standard rate; goods and services in
// Schedule 1 are exempt). One calculator for sales, purchases, quotations and
// the forms' previews, so the screen and the saved bill never disagree.

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

export interface VatLine {
  lineTotal: number; // after the line's discount, NPR
  vatExempt?: boolean | null;
}

export interface BillTotals {
  taxable: number; // amount VAT is charged on (taxable lines + labour); 0 on a non-VAT bill
  exempt: number; // VAT-exempt lines (and everything on a non-VAT bill)
  vat: number;
  total: number;
}

// Labour / service charges are taxable. A non-VAT bill charges no VAT, and its
// whole amount counts as exempt (how the VAT register has always shown it).
export function computeBillTotals(input: { lines: VatLine[]; laborCharges?: number | null; isVat: boolean }): BillTotals {
  const labour = Number(input.laborCharges) || 0;
  let taxed = labour;
  let free = 0;
  for (const l of input.lines) {
    const amount = Number(l.lineTotal) || 0;
    if (l.vatExempt) free += amount;
    else taxed += amount;
  }
  taxed = r2(taxed);
  free = r2(free);
  if (!input.isVat) return { taxable: 0, exempt: r2(taxed + free), vat: 0, total: r2(taxed + free) };
  const vat = r2(taxed * VAT_RATE);
  return { taxable: taxed, exempt: free, vat, total: r2(taxed + free + vat) };
}

// VAT on a return (credit / debit note) of a VAT bill: returned lines carry
// VAT only when taxable; an amount-only return (overcharge, later discount)
// takes the bill's taxable share. A bill saved before the split was kept has
// no split: all of it was taxable then.
export function returnVatFor(input: {
  lines?: { amount: number; vatExempt?: boolean | null }[];
  amount?: number;
  bill?: { taxableAmount?: unknown; exemptAmount?: unknown };
}): number {
  if (input.lines?.length) {
    return r2(input.lines.filter((l) => !l.vatExempt).reduce((s, l) => s + (Number(l.amount) || 0), 0) * VAT_RATE);
  }
  const amount = Number(input.amount) || 0;
  const taxable = input.bill?.taxableAmount == null ? null : Number(input.bill.taxableAmount);
  const exempt = input.bill?.exemptAmount == null ? null : Number(input.bill.exemptAmount);
  const share = taxable == null || exempt == null || taxable + exempt <= 0 ? 1 : taxable / (taxable + exempt);
  return r2(amount * share * VAT_RATE);
}

// Exports (VAT Act Schedule 2, as amended by Finance Ordinance No. 21 of 2083,
// in force 23 Mangsir 2083 = 9 Dec 2026): goods exported are zero-rated; a
// service exported is zero-rated only when billed in foreign currency. Billed
// in NPR, its services (and labour) are taxed at 13%. A line is GOODS when it
// is a stock item, else SERVICE, unless the line says otherwise.
export const EXPORT_SERVICE_RULE_START = '2026-12-09';
export const LINE_TYPES = ['GOODS', 'SERVICE'] as const;
export type LineType = (typeof LINE_TYPES)[number];

export function defaultLineType(line: { inventoryItemId?: string | null }): LineType {
  return line.inventoryItemId ? 'GOODS' : 'SERVICE';
}

// Which lines of an export carry no VAT (zero-rated or exempt), and whether
// the bill is a VAT bill (it has a taxed service line or labour).
export function exportLineVat(input: {
  foreign: boolean;
  billDate: Date | string;
  lines: { service: boolean; vatExempt?: boolean | null }[];
  labour?: number | null;
}): { isVat: boolean; noVat: boolean[] } {
  const day = typeof input.billDate === 'string' ? input.billDate.slice(0, 10) : input.billDate.toISOString().slice(0, 10);
  if (input.foreign || day < EXPORT_SERVICE_RULE_START) return { isVat: false, noVat: input.lines.map(() => true) };
  const noVat = input.lines.map((l) => !l.service || !!l.vatExempt);
  return { isVat: noVat.some((x) => !x) || (Number(input.labour) || 0) > 0, noVat };
}
