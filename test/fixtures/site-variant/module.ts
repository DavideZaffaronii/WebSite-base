/**
 * Pagine del build alternativo, con ciò che la base permette e le sue pagine non usano (es.
 * `ssr: false`). Lo carica modules/site/ come farebbe un progetto con le proprie aggiunte.
 */
import { fileURLToPath } from 'node:url'
import { defineNuxtModule, extendPages, extendRouteRules } from '@nuxt/kit'
import { site } from './site.ts'
import { FIXTURE_PAGES } from './names.ts'

const PAGES = [
  { path: FIXTURE_PAGES.spa, file: 'SpaPage', rules: { ssr: false } },
  { path: FIXTURE_PAGES.spaStatic, file: 'SpaPage', rules: { ssr: false, prerender: true } },
  { path: FIXTURE_PAGES.injected, file: 'InjectedPage', rules: {} },
  { path: FIXTURE_PAGES.injectedStatic, file: 'InjectedPage', rules: { prerender: true } },
]

export default defineNuxtModule({
  meta: { name: 'site-variant' },
  setup() {
    extendPages((pages) => {
      for (const { path, file } of PAGES) {
        const source = fileURLToPath(new URL(`./pages/${file}.vue`, import.meta.url))
        pages.push({ name: path, path: `/${path}`, file: source })
      }
    })
    for (const { path, rules } of PAGES) {
      for (const locale of site.locales) extendRouteRules(`/${locale}/${path}`, rules)
    }
  },
})
