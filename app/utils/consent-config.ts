/**
 * Configurazione di vanilla-cookieconsent secondo le Linee guida del Garante del 10/06/2021.
 * Testi: i18n/locales. Aspetto: app/assets/css/consent.css. Cosa si può cambiare: docs/COOKIE.md.
 */
import type { CookieConsentConfig, Category, Section, Translation } from 'vanilla-cookieconsent'
import type { LocaleCode, Localized } from '#shared/site/locales'
import {
  CONSENT_COOKIE_NAME,
  CONSENT_DAYS,
  categoriesNeedingConsent,
  type ConsentCategory,
  type CookieEntry,
} from '#shared/site/cookies'

interface ConsentOptions {
  cookies: readonly CookieEntry[]
  locale: LocaleCode
  locales: readonly LocaleCode[]
  policyVersion: number
  legalPages: Record<string, Localized>
  isHttps: boolean
  translate: (key: string, locale: LocaleCode) => string
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `_ga_*` nel registro diventa /^_ga_/, così revocando il consenso si cancellano tutti. */
const cookieName = (name: string) =>
  name.endsWith('*') ? new RegExp(`^${escapeRegExp(name.slice(0, -1))}`) : name

function buildCategories(options: ConsentOptions): Record<string, Category> {
  const optional = categoriesNeedingConsent(options.cookies).map((category) => {
    const names = options.cookies.filter((cookie) => cookie.category === category)
    // `enabled` non è mai true: nessuna casella è preselezionata
    return [
      category,
      {
        autoClear: {
          cookies: names.map(({ name }) => ({ name: cookieName(name) })),
          // Uno script già caricato non si può togliere: serve ricaricare la pagina
          reloadPage: true,
        },
      },
    ] as const
  })
  return { necessary: { enabled: true, readOnly: true }, ...Object.fromEntries(optional) }
}

function buildTranslation(options: ConsentOptions, locale: LocaleCode): Translation {
  const t = (key: string) => options.translate(`consent.${key}`, locale)

  const categorySection = (category: ConsentCategory): Section => ({
    title: t(`categories.${category}.title`),
    description: t(`categories.${category}.description`),
    linkedCategory: category,
    cookieTable: {
      headers: {
        name: t('table.name'),
        provider: t('table.provider'),
        purpose: t('table.purpose'),
        duration: t('table.duration'),
      },
      body: options.cookies
        .filter((cookie) => cookie.category === category)
        .map((cookie) => ({
          name: cookie.name,
          provider: cookie.provider,
          purpose: cookie.purpose[locale],
          duration: cookie.duration[locale],
        })),
    },
  })

  const link = (page: string, label: string) =>
    `<a href="${options.legalPages[page]?.[locale]}">${label}</a>`

  return {
    consentModal: {
      title: t('banner.title'),
      description: `${t('banner.description')}{{revisionMessage}}`,
      revisionMessage: `<br><br>${t('banner.revision')}`,
      acceptAllBtn: t('banner.acceptAll'),
      acceptNecessaryBtn: t('banner.rejectAll'),
      showPreferencesBtn: t('banner.manage'),
      // Mostra la X, che equivale a "Rifiuta"
      closeIconLabel: t('banner.close'),
      footer: [link('privacy', t('privacyPolicy')), link('cookie', t('cookiePolicy'))].join('\n'),
    },
    preferencesModal: {
      title: t('preferences.title'),
      acceptAllBtn: t('banner.acceptAll'),
      acceptNecessaryBtn: t('banner.rejectAll'),
      savePreferencesBtn: t('preferences.save'),
      closeIconLabel: t('preferences.close'),
      sections: [
        { title: t('preferences.introTitle'), description: t('preferences.introText') },
        ...(['necessary', ...categoriesNeedingConsent(options.cookies)] as const).map(
          categorySection,
        ),
      ],
    },
  }
}

export function buildConsentConfig(options: ConsentOptions): CookieConsentConfig {
  return {
    mode: 'opt-in',
    // Una nuova versione delle informative richiede di nuovo il consenso
    revision: options.policyVersion,
    // Gli script si caricano con useConsentScript(), non con <script type="text/plain">
    manageScriptTags: false,
    // Il banner non dipende da chi visita: vale anche per i browser automatici dei test
    hideFromBots: false,
    // Nessun "cookie wall": il sito resta utilizzabile
    disablePageInteraction: false,
    cookie: {
      name: CONSENT_COOKIE_NAME,
      expiresAfterDays: CONSENT_DAYS,
      // Vuoto = cookie legato al solo sito, senza attributo Domain: lo stesso che reimposta il server
      // (server/api/consent.post.ts). Con il default della libreria (Domain=<sito>) il browser ne
      // terrebbe due con lo stesso nome, e una revoca non rinnovata dal server tornerebbe indietro
      domain: '',
      sameSite: 'Lax',
      secure: options.isHttps,
    },
    guiOptions: {
      // Stessa evidenza per "Accetta" e "Rifiuta"
      consentModal: { layout: 'box', position: 'bottom left', equalWeightButtons: true },
      preferencesModal: { layout: 'box', equalWeightButtons: true },
    },
    categories: buildCategories(options),
    language: {
      default: options.locale,
      translations: Object.fromEntries(
        options.locales.map((locale) => [locale, () => buildTranslation(options, locale)]),
      ),
    },
  }
}
