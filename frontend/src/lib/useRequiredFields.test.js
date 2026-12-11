import { describe, it, expect } from 'vitest';
import { missingLines } from './useRequiredFields';

describe('missingLines — bill lines that need a name', () => {
  it('a bill with no named line: the first item turns red', () => {
    const r = missingLines([{ description: '', unit_price: 0 }, { description: '', unit_price: 0 }], [{ description: '', amount: 0 }]);
    expect(r).toEqual({ items: [true, false], labor: [false], any: true });
  });

  it('a line with a price but no name is red; empty rows are fine', () => {
    const r = missingLines([{ description: 'Paper', unit_price: 100 }, { description: ' ', unit_price: 50 }, { description: '', unit_price: 0 }], []);
    expect(r).toEqual({ items: [false, true, false], labor: [], any: true });
  });

  it('a named labour line alone is enough; labour with an amount needs a name', () => {
    expect(missingLines([{ description: '', unit_price: 0 }], [{ description: 'Repair', amount: 500 }]).any).toBe(false);
    expect(missingLines([{ description: 'Paper', unit_price: 1 }], [{ description: '', amount: 500 }])).toEqual({ items: [false], labor: [true], any: true });
  });
});
