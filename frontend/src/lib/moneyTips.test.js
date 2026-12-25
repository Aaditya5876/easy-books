import { describe, it, expect } from 'vitest';
import { MONEY_TIPS, tipText } from './moneyTips';
import ne from '../locales/ne.json';

const neValue = (key) => key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), ne);

// One place for the ⓘ help texts next to actions that change money or tax.
describe('money / tax help tips', () => {
  it('every tip has an i18n key and an English text', () => {
    for (const [name, tip] of Object.entries(MONEY_TIPS)) {
      expect(tip.key, name).toMatch(/^tips\.[a-zA-Z]+$/);
      expect(tip.text.length, name).toBeGreaterThan(20);
    }
  });

  it('every tip is translated to Nepali', () => {
    for (const [name, tip] of Object.entries(MONEY_TIPS)) expect(typeof neValue(tip.key), name).toBe('string');
  });

  it('tipText goes through t() with the English as the default', () => {
    const t = (key, opts) => `${key}|${opts.defaultValue}`;
    expect(tipText(t, 'vendorTerms')).toBe(`tips.vendorTerms|${MONEY_TIPS.vendorTerms.text}`);
    expect(tipText(t, 'nope')).toBe('');
  });

  it('the 180-day rule is stated as 180 days on the vendor tip', () => {
    expect(MONEY_TIPS.vendorTerms.text).toContain('180 days');
  });
});
