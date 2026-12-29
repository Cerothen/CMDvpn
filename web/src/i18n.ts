import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';

export const LANGUAGES = [{ id: 'en', name: 'English' }, { id: 'fr', name: 'Français' }, { id: 'de', name: 'Deutsch' }, { id: 'it', name: 'Italiano' }];
const loaders: Record<string, () => Promise<{ default: object }>> = {
  fr: () => import('./locales/fr.json'),
  de: () => import('./locales/de.json'),
  it: () => import('./locales/it.json'),
};
/** Marks a text as a key without translating it, for lists that are made before the language is known. */
export const tk = <K extends string>(key: K): K => key;

void i18n.use(initReactI18next).init({ resources: { en: { translation: en } }, lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false }, returnNull: false });

/** The text for a key. The pages are drawn anew when the language changes (see main.tsx), so this is always up to date. */
export const t = (key: string, vars?: Record<string, unknown>): string => i18n.t(key, vars ?? {});

/** Switches at once, without loading the page again. '' is the browser's language. */
export async function setLanguage(wanted: string) {
  const known = [wanted, ...navigator.languages].map((l) => l.slice(0, 2)).find((l) => l === 'en' || l in loaders) ?? 'en';
  if (known !== 'en' && !i18n.hasResourceBundle(known, 'translation')) {
    // An update may have replaced the file while this page was open. English is better than nothing.
    try { i18n.addResourceBundle(known, 'translation', (await loaders[known]()).default); } catch { return; }
  }
  document.documentElement.lang = known;
  await i18n.changeLanguage(known);
}
/** Kept in this browser, like the theme. */
export const chosenLanguage = () => localStorage.getItem('language') ?? '';
export function chooseLanguage(id: string) {
  if (id) localStorage.setItem('language', id); else localStorage.removeItem('language');
  return setLanguage(id);
}
export default i18n;
