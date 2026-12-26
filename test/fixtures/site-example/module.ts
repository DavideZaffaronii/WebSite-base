/**
 * Ciò che un progetto potrebbe aggiungere e il build deve rifiutare, solo quando
 * test/unit/site/build-block.test.ts lo chiede: una pagina (`FIXTURE_EXTRA_PAGE`) o la CSP di una route
 * (`FIXTURE_ROUTE_CSP`), su un indirizzo senza pagina o su quello di `FIXTURE_ROUTE_CSP_PATH`. Lo carica
 * modules/site/, e solo con `SITE_DIR`.
 */
import { fileURLToPath } from 'node:url'
import { defineNuxtModule, extendPages, extendRouteRules } from '@nuxt/kit'

export default defineNuxtModule({
  meta: { name: 'site-example' },
  setup() {
    const csp = process.env.FIXTURE_ROUTE_CSP
    const route = process.env.FIXTURE_ROUTE_CSP_PATH ?? '/it/prova-csp'
    if (csp) extendRouteRules(route, { headers: { 'Content-Security-Policy': csp } })

    const path = process.env.FIXTURE_EXTRA_PAGE
    if (!path) return
    const file = fileURLToPath(new URL('../../../app/pages/index.vue', import.meta.url))
    extendPages((pages) => {
      pages.push({ name: 'fixture-extra-page', path, file })
    })
  },
})
