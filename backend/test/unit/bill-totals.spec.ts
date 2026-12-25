import { computeBillTotals, returnVatFor } from '@easy-books/shared';

// One calculator for every bill (sales, purchase, quotation) and its preview:
// VAT 13% on the taxable lines + labour; VAT-exempt lines (Schedule 1 goods
// and services) carry none. Amounts are after each line's discount.
describe('computeBillTotals', () => {
  it('a VAT bill: 13% of the taxable lines and labour; exempt lines carry no VAT', () => {
    const t = computeBillTotals({
      lines: [{ lineTotal: 1000 }, { lineTotal: 500, vatExempt: true }],
      laborCharges: 200,
      isVat: true,
    });
    expect(t).toEqual({ taxable: 1200, exempt: 500, vat: 156, total: 1856 });
  });

  it('every line exempt: no VAT at all', () => {
    expect(computeBillTotals({ lines: [{ lineTotal: 300, vatExempt: true }], laborCharges: 0, isVat: true }))
      .toEqual({ taxable: 0, exempt: 300, vat: 0, total: 300 });
  });

  it('a non-VAT bill: no VAT, everything counted as exempt', () => {
    expect(computeBillTotals({ lines: [{ lineTotal: 1000 }, { lineTotal: 50, vatExempt: true }], laborCharges: 100, isVat: false }))
      .toEqual({ taxable: 0, exempt: 1150, vat: 0, total: 1150 });
  });

  it('rounds to paisa the way the bills always have', () => {
    expect(computeBillTotals({ lines: [{ lineTotal: 333.33 }], laborCharges: 0, isVat: true }))
      .toEqual({ taxable: 333.33, exempt: 0, vat: 43.33, total: 376.66 });
  });
});

describe('returnVatFor', () => {
  it('returned lines: VAT only on the taxable ones', () => {
    expect(returnVatFor({ lines: [{ amount: 100 }, { amount: 50, vatExempt: true }] })).toBe(13);
  });
  it('an amount only: VAT on the taxable share of the bill', () => {
    // Bill: 1200 taxable + 800 exempt → 60% taxable.
    expect(returnVatFor({ amount: 100, bill: { taxableAmount: 1200, exemptAmount: 800 } })).toBe(7.8);
  });
  it('an amount only on an old bill (no split saved): all taxable', () => {
    expect(returnVatFor({ amount: 100, bill: { taxableAmount: null, exemptAmount: null } })).toBe(13);
  });
});
