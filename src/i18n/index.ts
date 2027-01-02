import { useCallback } from 'react';
import { EN_MESSAGES } from './en';
import { ID_MESSAGES } from './id';
import { useGuratStore } from '../ui/store/useGuratStore';

export type Locale = 'en' | 'id';
export type TranslationKey = keyof typeof EN_MESSAGES;

export interface LocaleOption {
  id: Locale;
  label: string;
  nativeLabel: string;
}

export const SUPPORTED_LOCALES: readonly LocaleOption[] = Object.freeze([
  { id: 'en', label: 'English', nativeLabel: 'English' },
  { id: 'id', label: 'Indonesian', nativeLabel: 'Bahasa Indonesia' },
]);

const CATALOG: Record<Locale, Record<TranslationKey, string>> = {
  en: EN_MESSAGES,
  id: ID_MESSAGES,
};

export function isLocale(value: unknown): value is Locale {
  return value === 'en' || value === 'id';
}

export function translate(
  locale: Locale,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  const dictionary = CATALOG[locale] ?? EN_MESSAGES;
  const template = dictionary[key] ?? EN_MESSAGES[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, name)) {
      return String(vars[name]);
    }
    return match;
  });
}

export function useI18n(): {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
} {
  const locale = useGuratStore((s) => s.locale);
  const setLocale = useGuratStore((s) => s.setLocale);
  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) =>
      translate(locale, key, vars),
    [locale],
  );
  return { locale, setLocale, t };
}
