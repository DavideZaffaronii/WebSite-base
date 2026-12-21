import { z } from 'zod'

export const CONSENT_CATEGORIES = ['necessary', 'preferences', 'analytics', 'marketing'] as const
export type ConsentCategory = (typeof CONSENT_CATEGORIES)[number]

/** Cookie impostati dalla base: i nomi stanno qui perché li usano sia il codice sia il registro. */
export const CONSENT_COOKIE_NAME = 'cc_cookie'
export const LOCALE_COOKIE_NAME = 'i18n_locale'

const localizedText = z.strictObject({ it: z.string().trim().min(1), en: z.string().trim().min(1) })

export const cookieSchema = z.strictObject({
  /** Nome esatto, oppure con un `*` finale per i nomi variabili (es. `_ga_*`) */
  name: z.string().regex(/^[\w!#$%&'+.^`|~-]+\*?$/, 'nome del cookie non valido'),
  provider: z.string().trim().min(1),
  purpose: localizedText,
  duration: localizedText,
  category: z.enum(CONSENT_CATEGORIES),
  /** Sede del fornitore: fuori dalla UE serve una base per il trasferimento dei dati */
  providerLocation: z.enum(['UE', 'extra-UE']),
})

export const cookiesSchema = z.array(cookieSchema).superRefine((cookies, context) => {
  const names = cookies.map((cookie) => cookie.name)
  names.forEach((name, index) => {
    if (names.indexOf(name) !== index) {
      context.addIssue({
        code: 'custom',
        path: [index, 'name'],
        message: `cookie ripetuto: ${name}`,
      })
    }
  })
})

export type CookieEntry = z.output<typeof cookieSchema>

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
