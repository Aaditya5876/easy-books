// Ledger → Purchase / Sales Account rows: sorting and the credit-limit note.
const num = (v) => Number(v || 0);

// Name A→Z; Balance / Overdue biggest first (ties by name).
export function sortParties(list, by = 'name') {
  const key = by === 'balance' ? (p) => num(p.balance?.due) : by === 'overdue' ? (p) => num(p.balance?.overdue) : null;
  return [...list].sort((a, b) => (key ? key(b) - key(a) : 0) || a.name.localeCompare(b.name));
}

// How much of the credit limit the balance uses: null when no limit is set.
export function creditUse(party) {
  const limit = num(party.creditLimit);
  if (limit <= 0) return null;
  const percent = Math.round((num(party.balance?.due) / limit) * 100);
  return { limit, percent, over: percent > 100 };
}

// Totals for the cards above the table.
export function partyTotals(list) {
  const sum = (k) => Math.round(list.reduce((s, p) => s + num(p.balance?.[k]), 0) * 100) / 100;
  return { due: sum('due'), overdue: sum('overdue'), paidThisMonth: sum('paidThisMonth'), overdueCount: list.filter((p) => num(p.balance?.overdue) > 0).length };
}
