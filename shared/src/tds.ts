// TDS — tax deducted at source (Income Tax Act 2058, withholding). The payer
// keeps back a % of the bill's amount BEFORE VAT when paying, and deposits it
// with IRD (e-TDS) by the 25th of the next Nepali month.
//   Rs 10,000 + 13% VAT = 11,300 · TDS 1.5% of 10,000 = 150 · vendor gets 11,150.
// Rates depend on what is paid for, so a bill carries its own rate.

export const TDS_RATE_PRESETS: ReadonlyArray<{ rate: number; label: string }> = [
  { rate: 1.5, label: 'Services / contract — VAT-registered supplier' },
  { rate: 10, label: 'Rent (paid by a company)' },
  { rate: 15, label: 'Services from a PAN-only (non-VAT) supplier, or commission' },
];
export const TDS_MAX_RATE = 50;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const EPSILON = 0.005;

type TdsBill = { totalAmount: number; vatAmount: number; tdsRate: number | null | undefined };

// The bill's whole TDS: rate × (total − VAT).
export function billTds(bill: TdsBill): number {
  const rate = Number(bill.tdsRate) || 0;
  if (rate <= 0) return 0;
  const base = Number(bill.totalAmount) - (Number(bill.vatAmount) || 0);
  return base > 0 ? round2((base * rate) / 100) : 0;
}

// One payment of `cash` against a bill. `settled` = what the bill's payments
// have already cleared (cash + TDS), `tdsWithheld` = the TDS part of that.
// Returns the TDS this payment withholds and how much of the bill it clears.
// The payment that clears the bill takes exactly the TDS that is left, so the
// parts always add up to the bill's TDS.
export function tdsForPayment(
  bill: TdsBill & { settled: number; tdsWithheld: number },
  cash: number,
): { tds: number; settles: number; netDue: number } {
  const total = Number(bill.totalAmount);
  const totalTds = billTds(bill);
  const tdsLeft = round2(totalTds - (Number(bill.tdsWithheld) || 0));
  const netDue = round2(total - (Number(bill.settled) || 0) - tdsLeft);
  if (cash > netDue + EPSILON) {
    throw new Error(netDue <= EPSILON ? 'This bill is already fully paid' : `Payment is more than the amount due (${netDue})`);
  }
  let tds = 0;
  if (totalTds > 0) {
    tds = Math.abs(cash - netDue) <= EPSILON ? tdsLeft : round2((cash * totalTds) / (total - totalTds));
    tds = Math.min(tds, tdsLeft);
  }
  return { tds, settles: round2(cash + tds), netDue };
}

// A bill after its credit / debit notes: what is left of its total and VAT.
// Every "how much is due" sum works on this, so a return lowers the due and
// the TDS still to keep back.
export function netOfReturns(bill: { totalAmount: unknown; vatAmount: unknown; returnedAmount?: unknown; returnedVat?: unknown }) {
  return {
    totalAmount: round2(Number(bill.totalAmount) - (Number(bill.returnedAmount) || 0)),
    vatAmount: round2((Number(bill.vatAmount) || 0) - (Number(bill.returnedVat) || 0)),
  };
}

// TDS withheld in Nepali month "YYYY-MM" is deposited / filed (e-TDS) by the
// 25th of the following Nepali month.
export function tdsDepositDueBs(monthBs: string): string {
  const [y, m] = monthBs.split('-').map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${String(nm).padStart(2, '0')}-25`;
}
