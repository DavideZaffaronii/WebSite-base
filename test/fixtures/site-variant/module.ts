/**
 * Ciò che la base permette e le sue pagine non usano: pagine senza SSR, menu e piè di pagina ovunque.
 * Lo carica modules/site/ nel build alternativo, come farebbe un progetto con le proprie aggiunte.
 */
import { fileURLToPath } from 'node:url'
import { addServerHandler, defineNuxtModule, extendPages, extendRouteRules } from '@nuxt/kit'
import { site } from './site.ts'
import {
  FIXTURE_CACHE,
  FIXTURE_CACHED,
  FIXTURE_FAULT,
  FIXTURE_LIMITED,
  FIXTURE_PAGES,
  FIXTURE_PLACEHOLDERS,
} from './names.ts'

const PAGES = [
  // Fuori dalla sitemap: pages.spec.ts le apre tutte, e in un sito tutto statico il browser non può
  // aprire una pagina resa dal Worker. La prova csp.spec.ts, dove si può
  { path: FIXTURE_PAGES.spa, file: 'SpaPage', rules: { ssr: false, robots: false } },
  { path: FIXTURE_PAGES.spaStatic, file: 'SpaPage', rules: { ssr: false, prerender: true } },
  // Fuori dalla sitemap: violano la CSP di proposito, e pages.spec.ts la controlla su ogni pagina
  { path: FIXTURE_PAGES.injected, file: 'InjectedPage', rules: { robots: false } },
  {
    path: FIXTURE_PAGES.injectedStatic,
    file: 'InjectedPage',
    rules: { prerender: true, robots: false },
  },
  // Con un limite sulle letture, nei due modi in cui il Worker rende una pagina
  { path: FIXTURE_LIMITED.page, file: 'SpaPage', rules: { robots: false } },
  { path: FIXTURE_LIMITED.spa, file: 'SpaPage', rules: { ssr: false, robots: false } },
  // Testi legali lasciati a metà: solo quando un test del build li chiede, mai negli e2e
  ...(process.env.FIXTURE_PLACEHOLDERS
    ? [
        {
          path: FIXTURE_PLACEHOLDERS.static,
          file: 'PlaceholderStatic',
          rules: { prerender: true, robots: false },
        },
        { path: FIXTURE_PLACEHOLDERS.worker, file: 'PlaceholderWorker', rules: { robots: false } },
      ]
    : []),
]

const component = (name: string) =>
  fileURLToPath(new URL(`./components/${name}.vue`, import.meta.url))

export default defineNuxtModule({
  meta: { name: 'site-variant' },
  setup(_options, nuxt) {
    // Dopo che Nuxt ha trovato i componenti del progetto: quelli di prova li contengono
    nuxt.hook('app:resolve', (app) => {
      nuxt.options.alias['#e2e-fixture-app'] = app.mainComponent!
      nuxt.options.alias['#e2e-fixture-error'] = app.errorComponent!
      app.mainComponent = component('FramedApp')
      app.errorComponent = component('FramedError')
    })
    extendPages((pages) => {
      for (const { path, file } of PAGES) {
        const source = fileURLToPath(new URL(`./pages/${file}.vue`, import.meta.url))
        pages.push({ name: path, path: `/${path}`, file: source })
      }
    })
    for (const { path, rules } of PAGES) {
      for (const locale of site.locales) extendRouteRules(`/${locale}/${path}`, rules)
    }
    // `robots: false` la tiene fuori dalla sitemap, che altrimenti elencherebbe un indirizzo inesistente
    extendRouteRules(FIXTURE_CACHED, { swr: 60, robots: false })

    const headers = { 'cache-control': FIXTURE_CACHE.declared }
    const redirect = { to: '/it', statusCode: 301 } as const
    extendRouteRules(FIXTURE_CACHE.page, { headers })
    extendRouteRules(FIXTURE_CACHE.moved, { redirect })
    extendRouteRules(FIXTURE_CACHE.movedCached, { redirect, headers })
    addServerHandler({
      route: FIXTURE_CACHE.file,
      handler: fileURLToPath(new URL('./text-file.ts', import.meta.url)),
    })
    for (const route of [
      FIXTURE_CACHE.workerPage,
      FIXTURE_CACHE.workerMoved,
      FIXTURE_LIMITED.worker,
    ]) {
      addServerHandler({
        route,
        handler: fileURLToPath(new URL('./worker-page.ts', import.meta.url)),
      })
    }
    addServerHandler({
      route: FIXTURE_FAULT.path,
      handler: fileURLToPath(new URL('./fault.ts', import.meta.url)),
    })
  },
})
