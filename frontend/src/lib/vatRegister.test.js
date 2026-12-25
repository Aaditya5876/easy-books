import { describe, it, expect } from 'vitest';
import { VAT_ROW_NOTES, vatRowNote, vatRowHighlighted } from './vatRegister';
import ne from '../locales/ne.json';

const neValue = (key) => key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), ne);
const t = (key, opts) => opts.defaultValue.replace('{{reason}}', opts.reason ?? '');

// The server flags special VAT Register rows; the screen, print and Excel copy
// all show this note so an accountant can tell what each row is.
describe('VAT Register row notes', () => {
  it('an ordinary bill has no note and is not highlighted', () => {
    expect(vatRowNote({ number: 'PO-1', vat: 130 }, t)).toBe('');
    expect(vatRowHighlighted({ number: 'PO-1', vat: 130 })).toBe(false);
  });

  it('lost input VAT (180-day rule) is named', () => {
    const r = { isVatReversal: true, vat: -130 };
    expect(vatRowNote(r, t)).toBe('VAT credit lost: 180-day rule');
    expect(vatRowHighlighted(r)).toBe(true);
  });

  it('the undoing of lost VAT when its bill is cancelled is named, not shown as a plain cancellation', () => {
    expect(vatRowNote({ isVatReversal: true, isCancellation: true, cancelReason: 'Wrong vendor' }, t)).toBe('Lost VAT credit restored: bill cancelled');
  });

  it('a cancelled bill keeps its row, marked, and its minus row carries the reason', () => {
    expect(vatRowNote({ cancelled: true }, t)).toBe('Cancelled later');
    expect(vatRowHighlighted({ cancelled: true })).toBe(false);
    expect(vatRowNote({ isCancellation: true, cancelReason: 'Typed wrong PAN' }, t)).toBe('Cancellation: Typed wrong PAN');
    expect(vatRowNote({ isCancellation: true, cancelReason: null }, t)).toBe('Cancellation');
    expect(vatRowHighlighted({ isCancellation: true })).toBe(true);
  });

  it('a return that kept the VAT on the bill says so', () => {
    expect(vatRowNote({ isReturn: true, vatRetained: true }, t)).toBe('VAT kept on bill');
    expect(vatRowNote({ isReturn: true, vatRetained: true, cancelled: true }, t)).toBe('VAT kept on bill · Cancelled later');
  });

  it('notes avoid "(" and "," so the Excel copy, which strips them, keeps them readable', () => {
    for (const n of Object.values(VAT_ROW_NOTES)) expect(n.text, n.key).not.toMatch(/[(),]/);
  });

  it('every note is translated to Nepali', () => {
    for (const n of Object.values(VAT_ROW_NOTES)) expect(typeof neValue(n.key), n.key).toBe('string');
  });
});
