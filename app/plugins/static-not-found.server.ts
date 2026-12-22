/**
 * Il 404 di una lingua è un file solo (`/it/404.html`), mostrato a qualsiasi indirizzo che manca.
 * Nuxt scrive nella pagina il percorso con cui è stata creata e, se nel browser è diverso, ricarica:
 * qui lo farebbe all'infinito. Va tolto, come Nuxt fa già da sé per il `/404.html` generale
 * (`experimental.prerenderErrorPages`).
 */
import { site } from '#site-public'
import { notFoundFile } from '#shared/site/not-found'

const files: string[] = site.locales.map(notFoundFile)

export default defineNuxtPlugin({
  name: 'static-not-found',
  enforce: 'pre',
  setup(nuxtApp) {
    if (!files.includes(nuxtApp.ssrContext?.url ?? '')) return
    nuxtApp.hook('app:rendered', () => {
      delete nuxtApp.payload.path
      const error = nuxtApp.payload.error as { url?: string; data?: unknown } | undefined
      if (error) Object.assign(error, { url: undefined, data: undefined })
    })
  },
})
