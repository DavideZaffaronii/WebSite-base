/** Banner dei cookie. Se il registro site/cookies.ts ha solo cookie tecnici non carica nulla. */
import { cookies, site } from '#site-public'
import type { ConsentCategory } from '#shared/site/cookies'

declare module '#app' {
  interface RuntimeNuxtHooks {
    'consent:change': (categories: ConsentCategory[]) => void
    'consent:show-preferences': () => void
  }
}

export default defineNuxtPlugin((nuxtApp) => {
  const { isNeeded } = useConsent()
  if (!isNeeded) return

  const granted = useGrantedCategories()
  const { locale, t } = nuxtApp.$i18n

  /** Reimposta il cookie dal server (per Safari). Se non riesce, la scelta resta valida. */
  const persist = (record: unknown) =>
    $fetch('/api/consent', { method: 'POST', body: record as object, keepalive: true }).catch(
      () => undefined,
    )

  async function load() {
    // Tutto ciò che riguarda il banner si scarica qui: un sito con soli cookie tecnici non lo paga
    const [consent, { releaseBannerFocus }] = await Promise.all([
      import('vanilla-cookieconsent'),
      import('~/utils/consent-focus'),
      import('~/assets/css/consent.css'),
    ])

    const update = () => {
      granted.value = consent.getUserPreferences().acceptedCategories as ConsentCategory[]
      void nuxtApp.callHook('consent:change', granted.value)
    }
    const save = () => void persist(consent.getCookie())

    let restoreFocus = () => {}

    watch(locale, (language) => void consent.setLanguage(language))

    await consent.run({
      ...buildConsentConfig({
        cookies,
        locale: locale.value,
        locales: site.locales,
        policyVersion: site.policyVersion,
        legalPages: site.legalPages,
        isHttps: location.protocol === 'https:',
        translate: (key, language) => t(key, {}, { locale: language }),
      }),
      onModalReady: ({ modalName, modal }) => {
        if (modalName === 'consentModal') restoreFocus = releaseBannerFocus(modal)
      },
      onModalHide: ({ modalName }) => {
        if (modalName === 'consentModal') restoreFocus()
      },
      onFirstConsent: save,
      // Anche a ogni nuova visita, con la scelta già salvata
      onConsent: update,
      onChange: () => {
        update()
        save()
      },
    })
    return consent
  }

  let loading: ReturnType<typeof load> | null = null
  /** Carica il banner una volta sola; se il download non riesce, la prossima chiamata riprova. */
  function start() {
    loading ??= load().catch((error: unknown) => {
      loading = null
      throw error
    })
    return loading
  }

  // Un clic su "Preferenze cookie" può arrivare prima che il banner sia stato scaricato
  nuxtApp.hook('consent:show-preferences', async () => (await start()).showPreferences())

  // Dopo l'idratazione, per non rallentare la prima visualizzazione. Senza banner restano i soli
  // cookie tecnici: l'errore non va mostrato a chi visita
  onNuxtReady(() => void start().catch(() => undefined))
})
