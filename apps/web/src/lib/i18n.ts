import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import ar from '../locales/ar.json';
import fr from '../locales/fr.json';
import { RTL_LOCALES, type Locale } from '@bessma/shared';

const stored = (localStorage.getItem('locale') as Locale | null) ?? 'ar';

i18n.use(initReactI18next).init({
  resources: { ar: { translation: ar }, fr: { translation: fr } },
  lng: stored,
  fallbackLng: 'ar',
  interpolation: { escapeValue: false },
});

export function applyLocale(l: Locale) {
  localStorage.setItem('locale', l);
  document.documentElement.lang = l;
  document.documentElement.dir = RTL_LOCALES.includes(l) ? 'rtl' : 'ltr';
  if (i18n.language !== l) void i18n.changeLanguage(l);
}
applyLocale(stored);

export default i18n;
