import { LOCALE_COOKIE_NAME } from '../../shared/site/cookies.ts'
import type { LocaleCode } from '../../shared/site/locales.ts'

export const ROOT_SCRIPT_PATH = '/root-redirect.js'

const LANGUAGE_NAMES: Record<LocaleCode, string> = { it: 'Italiano', en: 'English' }
const LOCALE_COOKIE_SECONDS = 365 * 24 * 60 * 60

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`)

interface RootPageOptions {
  domain: string
  projectName: string
  locales: readonly LocaleCode[]
  defaultLocale: LocaleCode
}

/**
 * Pagina "/" statica (`rootPage: 'static'` in site/site.ts). Lo script è un file separato, quindi
 * rispetta la CSP senza hash. Senza JavaScript si va alla lingua di default.
 *
 * Per i motori di ricerca "/" non è una versione della home ma un doppione di quella nella lingua di
 * default: stesso `canonical` e stessi `hreflang` che dichiarano /it, /en e la sitemap, `x-default`
 * compreso. Con `rootPage: 'worker'` "/" è un redirect e non dichiara nulla: se qui `x-default`
 * indicasse "/", le due modalità direbbero cose diverse e nessuna pagina ricambierebbe il link.
 */
export function renderRootPage({
  domain,
  projectName,
  locales,
  defaultLocale,
}: RootPageOptions): string {
  const url = (locale: LocaleCode) => `https://${domain}/${locale}`
  return `<!doctype html>
<html lang="${defaultLocale}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(projectName)}</title>
    <link rel="canonical" href="${url(defaultLocale)}">
${locales.map((locale) => `    <link rel="alternate" hreflang="${locale}" href="${url(locale)}">`).join('\n')}
    <link rel="alternate" hreflang="x-default" href="${url(defaultLocale)}">
    <script src="${ROOT_SCRIPT_PATH}"></script>
    <noscript><meta http-equiv="refresh" content="0; url=/${defaultLocale}"></noscript>
  </head>
  <body>
    <ul>
${locales.map((locale) => `      <li><a href="/${locale}" lang="${locale}" hreflang="${locale}">${LANGUAGE_NAMES[locale]}</a></li>`).join('\n')}
    </ul>
  </body>
</html>
`
}

/**
 * Stesso comportamento del Worker: la lingua del browser conta solo al primo accesso, poi vale
 * quella ricordata nel cookie di @nuxtjs/i18n.
 */
export function renderRootScript({
  locales,
  defaultLocale,
}: Pick<RootPageOptions, 'locales' | 'defaultLocale'>): string {
  return `;(function () {
  var locales = ${JSON.stringify(locales)}
  var saved = (document.cookie.match(/(?:^|; )${LOCALE_COOKIE_NAME}=([^;]*)/) || [])[1]
  var wanted = [saved].concat(navigator.languages || [navigator.language])
  var locale = wanted
    .map(function (value) { return String(value || '').toLowerCase().split('-')[0] })
    .find(function (value) { return locales.indexOf(value) !== -1 }) || ${JSON.stringify(defaultLocale)}
  if (saved !== locale) {
    document.cookie = '${LOCALE_COOKIE_NAME}=' + locale + '; Path=/; Max-Age=${LOCALE_COOKIE_SECONDS}; SameSite=Lax; Secure'
  }
  location.replace('/' + locale + location.search + location.hash)
})()
`
}
