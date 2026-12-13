import { describe, expect, it } from 'vitest';
import { memoBillLink, memoParty, memoRef } from './memoRefs';

describe('memo references', () => {
  it('shows the bill number, never the internal id', () => {
    expect(memoRef({ category: 'purchase_bill', reference_id: '2b5f0c1e-8a0d-4c2e-9f1a-0d3c4b5a6e7f', linked_reference: 'PO/2083-84/0001' })).toBe('PO/2083-84/0001');
    expect(memoRef({ category: 'purchase_bill', reference_id: '2b5f0c1e-8a0d-4c2e-9f1a-0d3c4b5a6e7f' })).toBe('');
    expect(memoRef({ category: 'sales_bill', reference_id: 'INV-12' })).toBe('INV-12');
  });

  it('links a filed bill back to its page; typed-in papers have no link', () => {
    const id = '2b5f0c1e-8a0d-4c2e-9f1a-0d3c4b5a6e7f';
    expect(memoBillLink({ category: 'purchase_bill', reference_id: id })).toBe(`/purchase?open=${id}`);
    expect(memoBillLink({ category: 'sales_bill', reference_id: id })).toBe(`/sales?open=${id}`);
    expect(memoBillLink({ category: 'purchase_bill', reference_id: 'BILL-9' })).toBeNull();
    expect(memoBillLink({ category: 'supporting_doc', reference_id: id })).toBeNull();
  });

  it('filters purchase papers by vendor and sales papers by client', () => {
    expect(memoParty({ vendor_name: 'ITTI' })).toBe('ITTI');
    expect(memoParty({ client_name: 'Rabin KC' })).toBe('Rabin KC');
  });
});
