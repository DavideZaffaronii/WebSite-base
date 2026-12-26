/**
 * Ciò che un progetto potrebbe aggiungere e il build deve rifiutare, solo quando
 * test/unit/site/build-block.test.ts lo chiede: una pagina (`FIXTURE_EXTRA_PAGE`) o la CSP di una route
 * (`FIXTURE_ROUTE_CSP`). Lo carica modules/site/, e solo con `SITE_DIR`.
 */
import { fileURLToPath } from 'node:url'
import { defineNuxtModule, extendPages, extendRouteRules } from '@nuxt/kit'

export default defineNuxtModule({
  meta: { name: 'site-example' },
  setup() {
    const csp = process.env.FIXTURE_ROUTE_CSP
    if (csp) extendRouteRules('/it/prova-csp', { headers: { 'Content-Security-Policy': csp } })

    const path = process.env.FIXTURE_EXTRA_PAGE
    if (!path) return
    const file = fileURLToPath(new URL('../../../app/pages/index.vue', import.meta.url))
    extendPages((pages) => {
      pages.push({ name: 'fixture-extra-page', path, file })
    })
  },
})
