import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CookieEntry } from '#shared/site/cookies'
import { cookies, site } from '#site-public'
import { siteText } from '../helpers/texts'

const analytics: CookieEntry = {
  ...cookies[0]!,
  name: '_stats_*',
  category: 'analytics',
  purpose: { it: 'Statistiche di visita', en: 'Visit statistics' },
}

describe('configurazione del banner', () => {
  const build = (registry: CookieEntry[]) =>
    buildConsentConfig({
      cookies: registry,
      locale: 'it',
      locales: ['it', 'en'],
      policyVersion: 3,
      legalPages: site.legalPages,
      isHttps: true,
      translate: (key, locale) => useNuxtApp().$i18n.t(key, {}, { locale }),
    })

  it('rispetta le Linee guida del Garante', () => {
    const config = build([...cookies, analytics])
    expect(config).toMatchObject({
      mode: 'opt-in',
      revision: 3,
      disablePageInteraction: false,
      // `domain` vuoto: niente attributo Domain, come il cookie reimpostato dal server
      cookie: {
        name: 'cc_cookie',
        expiresAfterDays: 184,
        domain: '',
        sameSite: 'Lax',
        secure: true,
      },
      guiOptions: {
        consentModal: { equalWeightButtons: true },
        preferencesModal: { equalWeightButtons: true },
      },
    })
    // Nessuna categoria facoltativa preselezionata
    expect(Object.keys(config.categories)).toEqual(['necessary', 'analytics'])
    expect(config.categories.analytics).not.toHaveProperty('enabled')
  })

  it('cancella i cookie del registro quando si revoca il consenso', () => {
    const { autoClear } = build([...cookies, analytics]).categories.analytics!
    expect(autoClear).toEqual({ cookies: [{ name: /^_stats_/ }], reloadPage: true })
  })

  it('mostra testi, tabella dei cookie e link nella lingua giusta', async () => {
    await useNuxtApp().$i18n.setLocale('en')
    await useNuxtApp().$i18n.setLocale('it')
    const { translations } = build([...cookies, analytics]).language
    const texts = (locale: 'it' | 'en') => {
      const translation = translations[locale]
      if (typeof translation !== 'function') throw new Error('attesa una funzione')
      return JSON.stringify(translation())
    }
    expect(texts('it')).toContain(JSON.stringify(siteText('consent.banner.rejectAll')))
    expect(texts('it')).toContain('Statistiche di visita')
    expect(texts('it')).toContain(site.legalPages.cookie.it)
    expect(texts('en')).toContain(JSON.stringify(siteText('consent.banner.rejectAll', 'en')))
    expect(texts('en')).toContain('Visit statistics')
    // Una chiave mancante comparirebbe com'è scritta nel codice
    expect(texts('it') + texts('en')).not.toContain('consent.')
  })
})

describe('useConsent', () => {
  beforeEach(() => {
    useGrantedCategories().value = ['necessary']
  })

  it('di default accetta solo i cookie tecnici', () => {
    const { hasConsent, isNeeded } = useConsent()
    expect(isNeeded).toBe(false)
    expect(hasConsent('necessary')).toBe(true)
    expect(hasConsent('analytics')).toBe(false)
  })

  it('avvisa dei cambi finché non si smette di ascoltare', async () => {
    const listener = vi.fn()
    const stop = useConsent().onConsentChange(listener)
    await useNuxtApp().callHook('consent:change', ['necessary', 'analytics'])
    expect(listener).toHaveBeenCalledWith(['necessary', 'analytics'])
    stop()
    await useNuxtApp().callHook('consent:change', ['necessary'])
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('useConsentScript', () => {
  const scripts = () => document.head.querySelectorAll('script[src*="stats.example"]')

  it('rifiuta un servizio non dichiarato', () => {
    expect(() => useConsentScript('sconosciuto', 'https://x.example/a.js')).toThrow(
      /site\/site\.ts/,
    )
  })

  it('carica lo script una sola volta, solo dopo il consenso alla sua categoria', async () => {
    // Nessuna richiesta vera: happy-dom si comporta come se il file fosse stato caricato
    const { settings } = (window as unknown as { happyDOM: { settings: object } }).happyDOM
    Object.assign(settings, {
      disableJavaScriptFileLoading: true,
      handleDisabledFileLoadingAsSuccess: true,
    })
    site.thirdPartyServices.push({ id: 'stats', name: 'Stats', category: 'analytics' })
    useGrantedCategories().value = ['necessary']
    const src = 'https://stats.example/script.js'
    const { status } = useConsentScript('stats', src, { 'data-site': '1' })
    useConsentScript('stats', src)
    await nextTick()
    expect(status.value).toBe('waiting')
    expect(scripts()).toHaveLength(0)

    useGrantedCategories().value = ['necessary', 'marketing']
    await nextTick()
    expect(scripts()).toHaveLength(0)

    useGrantedCategories().value = ['necessary', 'analytics']
    await nextTick()
    expect(scripts()).toHaveLength(1)
    expect(scripts()[0]!.getAttribute('data-site')).toBe('1')
    await vi.waitFor(() => expect(status.value).toBe('loaded'), { timeout: 10_000 })
  })
})
