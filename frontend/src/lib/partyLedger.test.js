import { describe, expect, it } from 'vitest';
import { creditUse, partyTotals, sortParties } from './partyLedger';

const p = (name, due, overdue = 0, extra = {}) => ({ name, balance: { due: String(due), overdue, paidThisMonth: 10 }, ...extra });

describe('party ledger helpers', () => {
  const list = [p('Hari', 500, 0), p('Asha', 200, 200), p('Bina', 900, 50)];

  it('sorts by name, balance or overdue', () => {
    expect(sortParties(list).map((x) => x.name)).toEqual(['Asha', 'Bina', 'Hari']);
    expect(sortParties(list, 'balance').map((x) => x.name)).toEqual(['Bina', 'Hari', 'Asha']);
    expect(sortParties(list, 'overdue').map((x) => x.name)).toEqual(['Asha', 'Bina', 'Hari']);
  });

  it('shows credit-limit use only when a limit is set', () => {
    expect(creditUse(p('A', 500))).toBeNull();
    expect(creditUse(p('A', 500, 0, { creditLimit: '1000' }))).toEqual({ limit: 1000, percent: 50, over: false });
    expect(creditUse(p('A', 1200, 0, { creditLimit: 1000 })).over).toBe(true);
  });

  it('adds up the cards', () => {
    expect(partyTotals(list)).toEqual({ due: 1600, overdue: 250, paidThisMonth: 30, overdueCount: 2 });
  });
});
