import { cookies } from '#site-public'
import { categoriesNeedingConsent, type ConsentCategory } from '#shared/site/cookies'

export type { ConsentCategory }

/** Categorie accettate. Sul server, e finché non c'è una scelta, solo i cookie tecnici. */
export const useGrantedCategories = () =>
  useState<ConsentCategory[]>('consent', () => ['necessary'])

/**
 * Stato del consenso ai cookie. Il banner lo gestisce app/plugins/consent.client.ts.
 *
 * @example
 * const { hasConsent, showPreferences, isNeeded } = useConsent()
 * <button v-if="isNeeded" type="button" @click="showPreferences">…</button>
 */
export function useConsent() {
  const nuxtApp = useNuxtApp()
  const granted = useGrantedCategories()

  return {
    /** Falso se il sito usa solo cookie tecnici: non servono né banner né pulsante "preferenze". */
    isNeeded: categoriesNeedingConsent(cookies).length > 0,

    /** Reattivo: usato in un template o in un `computed` segue le scelte di chi visita. */
    hasConsent: (category: ConsentCategory) => granted.value.includes(category),

    /** Riapre la finestra delle preferenze (il link deve stare in ogni pagina, es. nel footer). */
    showPreferences: () => nuxtApp.callHook('consent:show-preferences'),

    /** Avvisa a ogni cambio di scelta, anche di una revoca. Restituisce la funzione per smettere. */
    onConsentChange(callback: (categories: ConsentCategory[]) => void) {
      const stop = nuxtApp.hook('consent:change', callback)
      if (getCurrentScope()) onScopeDispose(stop)
      return stop
    },
  }
}
