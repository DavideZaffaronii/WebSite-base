/**
 * Rende tutta statica la copia del progetto preparata da scripts/lib/static-site.ts, come fa un
 * template di siti vetrina: ogni pagina diventa un file, i redirect di `routeRules` diventano righe di
 * `_redirects` e chi apre una pagina inesistente riceve il file del 404. Nella copia è un modulo del
 * progetto: qui nessuno lo carica.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineNuxtModule } from '@nuxt/kit'

const NOT_FOUND = '/404.html'

export default defineNuxtModule({
  meta: { name: 'static-site-fixture' },
  setup(_options, nuxt) {
    nuxt.options.experimental.prerenderErrorPages = [404]

    let paths: string[] = []
    // Registrato per ultimo: le pagine hanno già i percorsi tradotti da @nuxtjs/i18n
    nuxt.hook('modules:done', () => {
      nuxt.hook('pages:resolved', (pages) => {
        paths = pages.map(({ path }) => path).filter((path) => path !== '/' && !path.includes(':'))
      })
    })

    nuxt.hook('nitro:init', (nitro) => {
      // Durante il prerender Nitro usa un altro preset
      if (nitro.options.preset !== 'cloudflare-module') return
      const redirects = Object.entries(nitro.options.routeRules).flatMap(([from, { redirect }]) =>
        redirect && !from.includes('*') && !from.endsWith('/_payload.json')
          ? [{ from, line: `${from} ${redirect.to} ${redirect.statusCode}` }]
          : [],
      )
      nitro.hooks.hook('prerender:routes', (routes) => {
        // Per ogni redirect Nuxt crea una pagina vuota, che non serve a nessuno
        const isRedirect = (path: string) => redirects.some(({ from }) => from === path)
        for (const path of paths) if (!isRedirect(path)) routes.add(path)
        routes.add(NOT_FOUND)
      })
      nitro.hooks.hook('prerender:generate', (route) => {
        // Per questa pagina 404 è lo stato giusto, ma fermerebbe il build
        if (route.route === NOT_FOUND && route.error?.statusCode === 404) delete route.error
      })
      nitro.hooks.hook('compiled', async () => {
        const file = join(nitro.options.output.publicDir, '_redirects')
        const own = await readFile(file, 'utf8').catch(() => '')
        await writeFile(file, [own, ...redirects.map(({ line }) => line), ''].join('\n'))
      })
    })
  },
})
