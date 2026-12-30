// Human-readable names for the locales the app ships with. The AI uses the
// current interface language for photo-analysis diary names, not the language
// of the source database row.
const LOCALE_NAMES = {
  en: 'English',
  ru: 'Russian',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
};

export function normalizeUiLocale(raw) {
  const code = String(raw || 'en').trim().toLowerCase().replace('_', '-').split('-')[0];
  return code || 'en';
}

export function uiLocaleInfo(raw) {
  const code = normalizeUiLocale(raw);
  return { code, name: LOCALE_NAMES[code] || code };
}
