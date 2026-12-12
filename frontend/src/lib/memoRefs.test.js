import { describe, expect, it } from 'vitest';
import { memoParty, memoRef } from './memoRefs';

describe('memo references', () => {
  it('shows the bill number, never the internal id', () => {
    expect(memoRef({ category: 'purchase_bill', reference_id: '2b5f0c1e-8a0d-4c2e-9f1a-0d3c4b5a6e7f', linked_reference: 'PO/2083-84/0001' })).toBe('PO/2083-84/0001');
    expect(memoRef({ category: 'purchase_bill', reference_id: '2b5f0c1e-8a0d-4c2e-9f1a-0d3c4b5a6e7f' })).toBe('');
    expect(memoRef({ category: 'sales_bill', reference_id: 'INV-12' })).toBe('INV-12');
  });

  it('filters purchase papers by vendor and sales papers by client', () => {
    expect(memoParty({ vendor_name: 'ITTI' })).toBe('ITTI');
    expect(memoParty({ client_name: 'Rabin KC' })).toBe('Rabin KC');
  });
});
