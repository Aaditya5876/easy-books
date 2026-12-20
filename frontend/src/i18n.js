import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

// English lives inline in components as `t('key', { defaultValue: 'English text' })`,
// so only Nepali needs a dictionary. Unknown keys fall back to their English default —
// untranslated screens simply stay English, nothing breaks.
// The Nepali dictionary (~380 KB) downloads only for people who use Nepali.
const LANG_KEY = 'easybooks_lang';

i18n.use(initReactI18next).init({
  resources: {},
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

let nepaliLoaded = null;
function loadNepali() {
  nepaliLoaded ??= import('./locales/ne.json').then((mod) => {
    i18n.addResourceBundle('ne', 'translation', mod.default ?? mod, true, true);
  });
  return nepaliLoaded;
}

async function setLanguage(lang) {
  if (lang === 'ne') await loadNepali();
  await i18n.changeLanguage(lang);
}

// Resolves once the saved language is ready, so Nepali users never see an
// English flash on start.
export const i18nReady = setLanguage(localStorage.getItem(LANG_KEY) === 'ne' ? 'ne' : 'en')
  .catch(() => i18n.changeLanguage('en'));

export function toggleLanguage() {
  const next = i18n.language === 'ne' ? 'en' : 'ne';
  localStorage.setItem(LANG_KEY, next);
  return setLanguage(next).catch(() => {});
}

export default i18n;
