/** Costanti e funzioni sui cookie usate anche nel browser: qui niente Zod, che peserebbe su ogni pagina. */
import type { Localized } from './locales.ts'

export const CONSENT_CATEGORIES = ['necessary', 'preferences', 'analytics', 'marketing'] as const
export type ConsentCategory = (typeof CONSENT_CATEGORIES)[number]

/** Cookie impostati dalla base: i nomi stanno qui perché li usano sia il codice sia il registro. */
export const CONSENT_COOKIE_NAME = 'cc_cookie'
export const LOCALE_COOKIE_NAME = 'i18n_locale'

/**
 * Sei mesi: prima di allora la richiesta non si ripete, salvo una nuova versione delle informative.
 * 184 giorni è la durata massima di sei mesi di calendario (es. dal 1° marzo al 1° settembre).
 */
export const CONSENT_DAYS = 184

export interface CookieEntry {
  /** Nome esatto, oppure con un `*` finale per i nomi variabili (es. `_ga_*`) */
  name: string
  provider: string
  purpose: Localized
  duration: Localized
  category: ConsentCategory
  /** Sede del fornitore: fuori dalla UE serve una base per il trasferimento dei dati */
  providerLocation: 'UE' | 'extra-UE'
}

export const defineCookies = (cookies: CookieEntry[]): CookieEntry[] => cookies

/** Categorie che richiedono il consenso e hanno almeno un cookie nel registro. */
export function categoriesNeedingConsent(cookies: readonly CookieEntry[]): ConsentCategory[] {
  return CONSENT_CATEGORIES.filter(
    (category) =>
      category !== 'necessary' && cookies.some((cookie) => cookie.category === category),
  )
}

export function isRegisteredCookie(cookies: readonly CookieEntry[], name: string): boolean {
  return cookies.some((cookie) =>
    cookie.name.endsWith('*') ? name.startsWith(cookie.name.slice(0, -1)) : cookie.name === name,
  )
}
