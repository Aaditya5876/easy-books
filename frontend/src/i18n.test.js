import { describe, it, expect, beforeAll, vi } from 'vitest';

// localStorage is not in the node test environment.
const store = {};
vi.stubGlobal('localStorage', {
  getItem: (k) => store[k] ?? null,
  setItem: (k, v) => { store[k] = String(v); },
});

describe('i18n loads Nepali only when it is used', () => {
  let i18n, i18nReady, toggleLanguage;
  beforeAll(async () => {
    ({ default: i18n, i18nReady, toggleLanguage } = await import('./i18n'));
    await i18nReady;
  });

  it('starts in English without the Nepali dictionary', () => {
    expect(i18n.language).toBe('en');
    expect(i18n.hasResourceBundle('ne', 'translation')).toBe(false);
    expect(i18n.t('nav.Dashboard', { defaultValue: 'Dashboard' })).toBe('Dashboard');
  });

  it('switching to Nepali downloads the dictionary and remembers the choice', async () => {
    await toggleLanguage();
    expect(i18n.language).toBe('ne');
    expect(i18n.hasResourceBundle('ne', 'translation')).toBe(true);
    expect(i18n.t('nav.Dashboard', { defaultValue: 'Dashboard' })).toBe('ड्यासबोर्ड');
    expect(store.easybooks_lang).toBe('ne');
  });

  it('switching back gives English again', async () => {
    await toggleLanguage();
    expect(i18n.language).toBe('en');
    expect(store.easybooks_lang).toBe('en');
  });
});
