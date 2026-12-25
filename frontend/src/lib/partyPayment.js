// Payment method on the Transactions form → the party-payments API's, and back.
export const PARTY_METHOD = { cash: 'CASH', bank: 'BANK_TRANSFER', cheque: 'CHEQUE', wallet: 'QR' };
export const FROM_PARTY_METHOD = { CASH: 'cash', BANK_TRANSFER: 'bank', CHEQUE: 'cheque', QR: 'wallet' };

const r2 = (v) => Math.round(Number(v) * 100) / 100;

// Transactions → pay a vendor / receive from a client, for the bills ticked.
// items: the party's outstanding list (opening balance first, then oldest bills).
// FULL pays every ticked bill's whole due; PART spreads the typed amount over
// the ticked bills, oldest first. Returns { amount, allocations } or { error }.
export function partyAllocations(items, picked, mode, amount) {
  const chosen = (items || []).filter((i) => (picked || []).includes(i.id));
  if (!chosen.length) return { error: 'pickBill' };
  const total = r2(chosen.reduce((s, i) => s + Number(i.due || 0), 0));
  if (mode === 'FULL') return { amount: total, total, allocations: chosen.map((i) => ({ billId: i.id, amount: r2(i.due) })) };
  const a = r2(amount);
  if (!(a > 0)) return { error: 'amount', total };
  if (a > total + 0.005) return { error: 'over', total };
  const allocations = [];
  let left = a;
  for (const i of chosen) {
    if (left <= 0.005) break;
    const take = r2(Math.min(left, Number(i.due)));
    allocations.push({ billId: i.id, amount: take });
    left = r2(left - take);
  }
  return { amount: a, total, allocations };
}

// Ticked VAT purchases this payment leaves unpaid (in part or whole): they
// keep their input VAT credit only if paid in full by the deadline.
export function vatCreditLeftUnpaid(items, picked, plan) {
  if (!plan || plan.error || !plan.allocations) return [];
  const paid = new Map(plan.allocations.map((a) => [a.billId, Number(a.amount)]));
  return (items || [])
    .filter((i) => (picked || []).includes(i.id) && i.vatCreditDeadline && (paid.get(i.id) ?? 0) < Number(i.due) - 0.005)
    .map((i) => ({ number: i.number, deadline: String(i.vatCreditDeadline).slice(0, 10) }));
}

// Bills as rows in Transactions: what is owed on each and its status.
export function billRowStatus(due, total, cancelled) {
  if (cancelled) return 'cancelled';
  if (due <= 0.005) return 'paid';
  return due < Number(total) - 0.005 ? 'partial' : 'unpaid';
}
