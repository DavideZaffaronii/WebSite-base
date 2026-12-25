/**
 * Una pagina in più, solo quando un test la chiede con `FIXTURE_EXTRA_PAGE`: serve a
 * test/unit/site/build-block.test.ts per provare che il build rifiuta un indirizzo. Lo carica
 * modules/site/, e solo con `SITE_DIR`.
 */
import { fileURLToPath } from 'node:url'
import { defineNuxtModule, extendPages } from '@nuxt/kit'

export default defineNuxtModule({
  meta: { name: 'site-example' },
  setup() {
    const path = process.env.FIXTURE_EXTRA_PAGE
    if (!path) return
    const file = fileURLToPath(new URL('../../../app/pages/index.vue', import.meta.url))
    extendPages((pages) => {
      pages.push({ name: 'fixture-extra-page', path, file })
    })
  },
})
