import { describe, it, expect } from 'vitest';
import { num, isLowStock, itemAgeDays, marginPercent, updateFormFrom, updateFormError, updatePayload, matchesFilters, EMPTY_FILTERS, inventoryName } from './inventory';

describe('inventory helpers', () => {
  it('turns API decimal text into numbers', () => {
    expect([num('20'), num('20.50'), num(''), num(null), num('abc'), num(7)]).toEqual([20, 20.5, 0, 0, 0, 7]);
  });

  it('low stock compares numbers, not text', () => {
    expect(isLowStock({ quantity: '10', low_stock_threshold: '5' })).toBe(false); // "10" <= "5" as text is true
    expect(isLowStock({ quantity: '5', low_stock_threshold: '5' })).toBe(true);
    expect(isLowStock({ quantity: '3', low_stock_threshold: '0' })).toBe(false); // 0 is not turned into 5
    expect(isLowStock({ quantity: '0', low_stock_threshold: '0' })).toBe(true);
  });

  it('age counts from when the item was added', () => {
    const now = new Date('2026-12-11T00:00:00Z');
    expect(itemAgeDays({ created_at: '2026-12-01T00:00:00Z' }, now)).toBe(10);
    expect(itemAgeDays({}, now)).toBe(null);
  });

  it('margin works on text prices', () => {
    expect(marginPercent('20', '25')).toBe(25);
    expect(marginPercent('0', '25')).toBe(null);
  });

  it('update dialog saves the listed prices as numbers', () => {
    const form = updateFormFrom({ item_name: 'Cetamol', unit: 'Strip', low_stock_threshold: '5.000', aging_days: 90, quantity: '44', unit_purchase_price: '20', unit_selling_price: '0', stock_location: null, image_url: '/x.png' });
    expect([form.unit_purchase_price, form.unit_selling_price, form.low_stock_threshold]).toEqual(['20', '', '5']);
    const p = updatePayload({ ...form, item_name: '  Cetamol 500 ' });
    expect(p).toMatchObject({ item_name: 'Cetamol 500', unit: 'Strip', low_stock_threshold: 5, aging_days: 90, unit_purchase_price: 20, unit_selling_price: 0, image_url: '/x.png', stock_location: '', brand: '' });
    expect('quantity' in p).toBe(false);
    expect([form.vat_exempt, p.vat_exempt]).toEqual([false, false]);
    expect([form.hs_code, p.hs_code]).toEqual(['', '']);
    expect(updatePayload(updateFormFrom({ item_name: 'Tea', unit: 'kg', hs_code: ' 0902.30 ' })).hs_code).toBe('0902.30');
    expect(updatePayload({ ...updateFormFrom({ item_name: 'Rice', unit: 'kg', vat_exempt: true }) }).vat_exempt).toBe(true);
    const q = updatePayload({ ...form, image_url: '', aging_days: '' }, { location: false });
    expect(['stock_location' in q, 'aging_days' in q, q.image_url]).toEqual([false, false, '']);
  });

  it('update needs a name and a unit', () => {
    expect(updateFormError({ item_name: ' ', unit: 'PCS' })).toBe('name');
    expect(updateFormError({ item_name: 'A', unit: '__custom__' })).toBe('unit');
    expect(updateFormError({ item_name: 'A', unit: 'PCS' })).toBe('');
  });

  it('filters use numbers and the added date', () => {
    const now = new Date('2026-12-11T00:00:00Z');
    const item = { item_name: 'Cetamol', quantity: '10', unit_selling_price: '25', created_at: '2026-11-01T00:00:00Z' };
    expect(matchesFilters(item, EMPTY_FILTERS, now)).toBe(true);
    expect(matchesFilters(item, { ...EMPTY_FILTERS, name: 'ceta' }, now)).toBe(true);
    expect(matchesFilters(item, { ...EMPTY_FILTERS, qty_min: '9' }, now)).toBe(true);
    expect(matchesFilters(item, { ...EMPTY_FILTERS, qty_min: '11' }, now)).toBe(false);
    expect(matchesFilters(item, { ...EMPTY_FILTERS, price_min: '100' }, now)).toBe(false);
    expect(matchesFilters(item, { ...EMPTY_FILTERS, date_from: '30' }, now)).toBe(true);
    expect(matchesFilters(item, { ...EMPTY_FILTERS, date_from: '60' }, now)).toBe(false);
    expect(matchesFilters(item, { ...EMPTY_FILTERS, stock_location: 'admin@x.com' }, now)).toBe(false);
  });
});

// Items added from the Inventory form have a name and often no description;
// the name is what Sales and search must show.
describe('inventoryName', () => {
  it('is the item name, falling back to the description', () => {
    expect(inventoryName({ item_name: 'Rice', description: '' })).toBe('Rice');
    expect(inventoryName({ item_name: 'Rice', description: 'Long grain' })).toBe('Rice');
    expect(inventoryName({ item_name: '', description: 'Test goods' })).toBe('Test goods');
    expect(inventoryName({})).toBe('');
  });
});
