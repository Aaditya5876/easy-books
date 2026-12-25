import { describe, it, expect } from 'vitest';
import { partyAllocations, billRowStatus } from './partyPayment';

const items = [
  { id: 'OPENING', number: null, due: 500 },
  { id: 'b1', number: 'PO-1', due: 1000 },
  { id: 'b2', number: 'PO-2', due: 300 },
];

describe('partyAllocations', () => {
  it('Full pays every ticked bill in full', () => {
    expect(partyAllocations(items, ['b1', 'b2'], 'FULL')).toEqual({
      amount: 1300, total: 1300, allocations: [{ billId: 'b1', amount: 1000 }, { billId: 'b2', amount: 300 }],
    });
  });
  it('Part spreads the amount over the ticked bills, oldest first', () => {
    expect(partyAllocations(items, ['OPENING', 'b1'], 'PART', '700').allocations)
      .toEqual([{ billId: 'OPENING', amount: 500 }, { billId: 'b1', amount: 200 }]);
    expect(partyAllocations(items, ['b2'], 'PART', 120).allocations).toEqual([{ billId: 'b2', amount: 120 }]);
  });
  it('needs a bill, an amount, and no more than is due', () => {
    expect(partyAllocations(items, [], 'FULL').error).toBe('pickBill');
    expect(partyAllocations(items, ['b2'], 'PART', '').error).toBe('amount');
    expect(partyAllocations(items, ['b2'], 'PART', 301)).toEqual({ error: 'over', total: 300 });
  });
});

describe('billRowStatus', () => {
  const bill = (o) => ({ total_amount: 1000, paid_amount: 0, returned_amount: 0, tds_amount: 0, tds_withheld: 0, status: 'PENDING', ...o });
  it('unpaid / partial / paid / cancelled', () => {
    expect(billRowStatus(bill())).toBe('unpaid');
    expect(billRowStatus(bill({ paid_amount: 400 }))).toBe('partial');
    expect(billRowStatus(bill({ paid_amount: 1000 }))).toBe('paid');
    expect(billRowStatus(bill({ status: 'CANCELLED' }))).toBe('cancelled');
    expect(billRowStatus(bill({ status: 'cancelled' }))).toBe('cancelled');
  });

  // TDS to be kept back lowers what is owed in cash; it is not a payment.
  it('an unpaid bill with TDS to keep back is unpaid, not part paid', () => {
    expect(billRowStatus(bill({ total_amount: 1130, tds_amount: 15 }))).toBe('unpaid');
    expect(billRowStatus(bill({ total_amount: 1130, tds_amount: 15, paid_amount: 1130, tds_withheld: 15 }))).toBe('paid');
  });

  it('a return is not a payment: partly returned and unpaid stays unpaid, fully returned is returned', () => {
    expect(billRowStatus(bill({ returned_amount: 300 }))).toBe('unpaid');
    expect(billRowStatus(bill({ returned_amount: 1000 }))).toBe('returned');
  });
});
