/** Lingue supportate dal template. I testi vanno sempre scritti in tutte. */
export const LOCALES = ['it', 'en'] as const

export type LocaleCode = (typeof LOCALES)[number]
export type Localized<T = string> = Record<LocaleCode, T>

export function isLocaleCode(value: unknown): value is LocaleCode {
  return LOCALES.includes(value as LocaleCode)
}
