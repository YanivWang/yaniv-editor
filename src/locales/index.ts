/**
 * Locales Public Entry
 */

export {
  BUILTIN_LOCALE_CODES,
  createI18n,
  ensureLocalesLoaded,
  loadLocale,
  normalizeLocaleCode,
  t,
  useI18n,
} from "./manager";
export type { LocaleCode, LocaleMessages } from "./manager";
export type { TiptapLocale } from "./types";
