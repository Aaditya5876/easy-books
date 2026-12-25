import { billTds as billTdsShared, tdsForPayment, paymentTermsDays, netOfReturns, computeBillTotals, vatCreditDeadline } from '@easy-books/shared';

// Purchase / sales bill money helpers — shared by the Purchase and Sales
// pages, the Record Payment dialog and the vendor/client statements.

// CASH posts to "Cash in Hand"; every other method to "Bank Account".
export const PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER', 'CHEQUE', 'QR'];

export const round2 = (v) => Math.round(Number(v || 0) * 100) / 100;

// TDS on a bill being written: rate % of the amount before VAT (same rule as the server).
export function billTds({ total, vat, rate }) {
  return billTdsShared({ totalAmount: Number(total) || 0, vatAmount: Number(vat) || 0, tdsRate: Number(rate) || 0 });
}

// TDS still to be kept back from future payments.
const tdsLeft = (row) => Math.max(0, round2(Number(row?.tds_amount || 0) - Number(row?.tds_withheld || 0)));

// What is still to be paid in cash: total − returns (credit / debit notes)
// − what payments cleared (cash + TDS) − the TDS that will be kept back from
// the rest. No TDS, no returns → total − paid. A cancelled bill owes nothing.
export function billDue(row) {
  if (String(row?.status || '').toUpperCase() === 'CANCELLED') return 0;
  return Math.max(0, round2(Number(row?.total_amount || 0) - Number(row?.returned_amount || 0) - Number(row?.paid_amount || 0) - tdsLeft(row)));
}

// Paid more than what is left after returns (money that can be refunded).
export function billOverpaid(row) {
  return Math.max(0, round2(Number(row?.paid_amount || 0) + tdsLeft(row) - (Number(row?.total_amount || 0) - Number(row?.returned_amount || 0))));
}

// A return's amounts the same way the server works them out: before VAT,
// 13% VAT when the bill is a VAT bill, total.
export const VAT_RATE = 0.13;

// A bill form's VAT preview, the same way the server works it out: 13% on
// the taxable lines (NPR line totals) + labour; VAT-exempt lines carry none.
// → { taxable, exempt, vat, total }
export function billVatPreview(items, lineTotals, labour, isVat) {
  return computeBillTotals({
    lines: (items || []).map((it, n) => ({ lineTotal: Number(lineTotals[n]) || 0, vatExempt: !!it.vat_exempt })),
    laborCharges: Number(labour) || 0,
    isVat: !!isVat,
  });
}

// A return's VAT, the same way the server works it out: returned lines carry
// VAT only when taxable; an amount-only return takes the bill's taxable share
// (a bill without a saved split was all taxable). Keeping the VAT → none.
export function returnVatPreview({ isVat, retain, lines, amount, bill }) {
  if (!isVat || retain) return 0;
  if (lines?.length) return round2(lines.filter((l) => !l.vatExempt).reduce((s, l) => s + (Number(l.amount) || 0), 0) * VAT_RATE);
  const taxable = bill?.taxableAmount == null ? null : Number(bill.taxableAmount);
  const exempt = bill?.exemptAmount == null ? null : Number(bill.exemptAmount);
  const share = taxable == null || exempt == null || taxable + exempt <= 0 ? 1 : taxable / (taxable + exempt);
  return round2((Number(amount) || 0) * share * VAT_RATE);
}
export function returnTotals(net, isVat) {
  const n = round2(net);
  const vat = isVat ? round2(n * VAT_RATE) : 0;
  return { net: n, vat, total: round2(n + vat) };
}

// What a payment of `cash` would keep back as TDS and clear on the bill
// (null when it is more than is due) — the server's own rule.
export function tdsPreview(row, cash) {
  try {
    const net = netOfReturns({ totalAmount: row?.total_amount, vatAmount: row?.vat_amount, returnedAmount: row?.returned_amount, returnedVat: row?.returned_vat });
    const { tds, settles } = tdsForPayment({
      totalAmount: net.totalAmount, vatAmount: net.vatAmount, tdsRate: Number(row?.tds_rate || 0),
      settled: Number(row?.paid_amount || 0), tdsWithheld: Number(row?.tds_withheld || 0),
    }, Number(cash) || 0);
    return { tds, settles };
  } catch {
    return null;
  }
}

// PENDING (nothing paid) | PARTIAL | PAID | CANCELLED — read from the money.
export function billStatusKey(row) {
  if (row?.status === 'CANCELLED') return 'CANCELLED';
  const total = Number(row?.total_amount || 0);
  if (total > 0 && Number(row?.returned_amount || 0) >= total - 0.005) return 'RETURNED';
  const paid = Number(row?.paid_amount || 0);
  if (paid <= 0.005) return 'PENDING';
  return billDue(row) <= 0.005 ? 'PAID' : 'PARTIAL';
}

// `payNow` = { mode: 'CREDIT' | 'FULL' | 'PARTIAL', method, amount, reference }
export function validatePayNow(payNow, total) {
  if (!payNow || payNow.mode === 'CREDIT') return null;
  if (!payNow.method) return 'methodRequired';
  if (payNow.method === 'CHEQUE' && !String(payNow.reference || '').trim()) return 'chequeNumberRequired';
  if (payNow.mode === 'PARTIAL') {
    const amount = Number(payNow.amount);
    if (payNow.amount === '' || !Number.isFinite(amount) || amount <= 0) return 'amountRequired';
    if (amount > round2(total) + 0.005) return 'amountTooHigh';
  }
  return null;
}

export function buildPayNow(payNow) {
  if (!payNow || payNow.mode === 'CREDIT') return { type: 'CREDIT' };
  const reference = String(payNow.reference || '').trim();
  return {
    type: payNow.mode,
    ...(payNow.mode === 'PARTIAL' ? { amount: round2(payNow.amount) } : {}),
    paymentMethod: payNow.method,
    ...(reference ? { referenceNumber: reference } : {}),
    ...(payNow.method !== 'CASH' && payNow.bank_account_id ? { bankAccountId: payNow.bank_account_id } : {}),
    ...(payNow.method === 'CHEQUE' && payNow.cheque_date ? { chequeDate: payNow.cheque_date } : {}),
    // Payment proof (upload results or paths) → the paths the server keeps.
    ...(payNow.proof?.length ? { attachments: payNow.proof.map((f) => (typeof f === 'string' ? f : f?.url)).filter(Boolean) } : {}),
  };
}

// `payment` = { amount, method, date, reference }
export function validatePayment(payment, due) {
  const amount = Number(payment?.amount);
  if (payment?.amount === '' || !Number.isFinite(amount) || amount <= 0) return 'amountRequired';
  if (amount > round2(due) + 0.005) return 'amountTooHigh';
  if (!payment?.method) return 'methodRequired';
  if (!payment?.date) return 'dateRequired';
  if (payment.method === 'CHEQUE' && !String(payment.reference || '').trim()) return 'chequeNumberRequired';
  return null;
}

const normalise = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

// The saved vendor/client picked from the dropdown — but only while the name
// field still shows that party. If the user picked one and then typed another
// name, the server links (or creates) by the typed name instead.
export function partyPayload(selectedId, typedName, saved) {
  const party = selectedId ? (saved || []).find((p) => p.id === selectedId) : null;
  return { id: party && normalise(party.name) === normalise(typedName) ? party.id : undefined };
}

export function apiErrorMessage(err, fallback) {
  const msg = err?.response?.data?.message;
  if (typeof msg === 'string' && msg) return msg;
  if (Array.isArray(msg) && msg.length) return msg.join(', ');
  const fields = msg?.fieldErrors;
  if (fields && typeof fields === 'object') {
    const parts = Object.entries(fields).map(([k, v]) => `${k}: ${[].concat(v).join(', ')}`);
    if (parts.length) return parts.join('; ');
  }
  return fallback;
}

// Money still owed and the due date has passed (not on the day itself).
// `today` is YYYY-MM-DD in the shop's own date (defaults to this browser's).
export function isBillOverdue(row, today = new Date().toLocaleDateString('en-CA')) {
  if (!row?.due_date || row?.status === 'CANCELLED') return false;
  return String(row.due_date).slice(0, 10) < today && billDue(row) > 0.005;
}

// Due date from a vendor's / client's payment terms: bill date + NET days
// (YYYY-MM-DD), or '' for Immediate / no terms. The server applies the same
// rule when a udharo bill is saved without a due date.
// CUSTOM terms use the party's agreed creditDays.
export function dueFromTerms(billDate, terms, creditDays) {
  const days = paymentTermsDays(terms, creditDays);
  if (!days || !billDate) return '';
  const d = new Date(`${billDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// What this bill leaves owing, from the pay-now choice: udharo = all of it,
// part paid = the rest, paid in full = nothing.
export function owedOnBill(payNow, netTotal) {
  if (!payNow || payNow.mode === 'CREDIT') return round2(netTotal);
  if (payNow.mode === 'PARTIAL') return Math.max(0, round2(netTotal - Number(payNow.amount || 0)));
  return 0;
}

// A party's credit limit against what they would owe after this bill
// (null when no limit is set).
export function creditCheck(party, owedOnThisBill) {
  if (party?.credit_limit === null || party?.credit_limit === undefined || party?.credit_limit === '') return null;
  const limit = Number(party.credit_limit);
  const owed = round2(Number(party.balance?.due || 0));
  const after = round2(owed + Number(owedOnThisBill || 0));
  return { limit, owed, after, left: round2(limit - after), over: after > limit + 0.005 };
}

// 180-day input VAT rule (VAT Act s.17(9)) on a purchase bill: its claim
// deadline and where it stands. null = nothing to show (no deadline, paid in
// full, cancelled). 'open' / 'soon' (30 days or less, the last day included) /
// 'lapsed' (past it, booked by tonight's run) / 'lost' (credit taken back —
// paying later does not bring it back). `today` is the Nepal day YYYY-MM-DD.
export const VAT_CREDIT_SOON_DAYS = 30;
const dayNo = (d) => Math.round(new Date(`${String(d).slice(0, 10)}T00:00:00Z`).getTime() / 86400000);
export function vatCreditState(bill, today) {
  if (!bill || billStatusKey(bill) === 'CANCELLED' || bill.status === 'CANCELLED') return null;
  if (bill.vat_credit_reversed_at) return { state: 'lost', amount: round2(bill.vat_credit_reversed_amount) };
  if (!bill.vat_credit_deadline || billDue(bill) <= 0.005) return null;
  const deadline = String(bill.vat_credit_deadline).slice(0, 10);
  const daysLeft = dayNo(deadline) - dayNo(today);
  const state = daysLeft < 0 ? 'lapsed' : daysLeft <= VAT_CREDIT_SOON_DAYS ? 'soon' : 'open';
  return { state, daysLeft, deadline };
}

// Purchase form: the VAT claim deadline (YYYY-MM-DD) a new VAT bill will get
// when not paid in full now — the server's rule (shared vatCreditDeadline),
// with the vendor's written agreement when it has one. null = none.
export function newBillVatDeadline({ isVat, vatAmount, billDate, payMode, vendor }) {
  if (!isVat || payMode === 'FULL' || !billDate) return null;
  const agreement = vendor?.credit_agreement_date
    ? { date: String(vendor.credit_agreement_date).slice(0, 10), paymentTerms: vendor.payment_terms, creditDays: vendor.credit_days }
    : null;
  const d = vatCreditDeadline({ billDate: String(billDate).slice(0, 10), vatAmount: Number(vatAmount) || 0, agreement });
  return d ? d.toISOString().slice(0, 10) : null;
}

// Paying less than what is due on a VAT purchase still inside its deadline:
// the credit is kept only when the bill is paid in full by then.
export function partPayLeavesVatAtRisk(bill, amount) {
  if (!bill?.vat_credit_deadline || bill.vat_credit_reversed_at) return false;
  return Number(amount) < billDue(bill) - 0.005;
}

// The "keep VAT" choice on a return made after the bill's credit term: only on
// a VAT bill whose due date has passed (no due date = the term is over).
// Forced on for a purchase whose VAT credit was already reversed (the server
// enforces both).
export function canRetainVat(bill, noteDate) {
  if (bill?.vat_credit_reversed_at) return { allowed: true, forced: true };
  if (!bill?.is_vat) return { allowed: false, forced: false };
  const due = bill.due_date ? String(bill.due_date).slice(0, 10) : null;
  return { allowed: !due || String(noteDate).slice(0, 10) > due, forced: false };
}
