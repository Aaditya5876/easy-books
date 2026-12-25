import { describe, it, expect } from 'vitest';
import { PARTY_METHOD, FROM_PARTY_METHOD, partyAllocations, vatCreditLeftUnpaid } from './partyPayment';

describe('party payment methods', () => {
  it('map both ways', () => {
    for (const [ui, apiValue] of Object.entries(PARTY_METHOD)) expect(FROM_PARTY_METHOD[apiValue]).toBe(ui);
  });
});

// A part payment that leaves a VAT purchase unpaid: its input VAT credit is
// kept only if the bill is paid in full by its deadline.
describe('vatCreditLeftUnpaid', () => {
  const items = [
    { id: 'a', number: 'P-1', due: 1130, vatCreditDeadline: '2027-06-18T00:00:00.000Z' },
    { id: 'b', number: 'P-2', due: 500, vatCreditDeadline: null },
    { id: 'c', number: 'P-3', due: 2260, vatCreditDeadline: '2027-07-01T00:00:00.000Z' },
  ];
  it('lists ticked VAT bills a part payment does not pay in full, with their deadlines', () => {
    const plan = partyAllocations(items, ['a', 'b', 'c'], 'PART', 1500);
    expect(vatCreditLeftUnpaid(items, ['a', 'b', 'c'], plan)).toEqual([{ number: 'P-3', deadline: '2027-07-01' }]);
    const less = partyAllocations(items, ['a', 'c'], 'PART', 1000);
    expect(vatCreditLeftUnpaid(items, ['a', 'c'], less)).toEqual([{ number: 'P-1', deadline: '2027-06-18' }, { number: 'P-3', deadline: '2027-07-01' }]);
  });
  it('nothing when paid in full, or no plan yet', () => {
    expect(vatCreditLeftUnpaid(items, ['a', 'c'], partyAllocations(items, ['a', 'c'], 'FULL'))).toEqual([]);
    expect(vatCreditLeftUnpaid(items, [], { error: 'pickBill' })).toEqual([]);
  });
});
