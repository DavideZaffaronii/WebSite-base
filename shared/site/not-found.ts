import type { LocaleCode } from './locales.ts'

/** Dove il build scrive la pagina 404 di una lingua (modules/static-pages/). */
export const notFoundFile = (locale: LocaleCode) => `/${locale}/404.html`

/**
 * Lingua scritta nell'indirizzo, oppure `null`. Per `/pagina-che-manca` non c'è modo di saperla: il
 * file è uno solo per tutti, quindi non può dipendere dal browser di chi visita.
 */
export function localeInPath<Code extends LocaleCode>(
  path: string,
  locales: readonly Code[],
): Code | null {
  const segment = path.split('/')[1]
  return locales.find((locale) => locale === segment) ?? null
}
