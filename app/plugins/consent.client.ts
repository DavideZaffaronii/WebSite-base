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

  async function start() {
    const [consent] = await Promise.all([
      import('vanilla-cookieconsent'),
      import('~/assets/css/consent.css'),
    ])

    const update = () => {
      granted.value = consent.getUserPreferences().acceptedCategories as ConsentCategory[]
      void nuxtApp.callHook('consent:change', granted.value)
    }
    const save = () => void persist(consent.getCookie())

    nuxtApp.hook('consent:show-preferences', () => consent.showPreferences())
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
      onFirstConsent: save,
      // Anche a ogni nuova visita, con la scelta già salvata
      onConsent: update,
      onChange: () => {
        update()
        save()
      },
    })
  }

  // Dopo l'idratazione, per non rallentare la prima visualizzazione
  onNuxtReady(start)
})
