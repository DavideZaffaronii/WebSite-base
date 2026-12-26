/**
 * Sito tutto statico: ogni pagina diventa un file al build e il Worker serve solo per gli endpoint.
 * - Prerenderizza tutte le pagine, anche quelle che nessun link raggiunge, e segue i link.
 * - Crea un 404 per ogni lingua (`/it/404.html`), oltre a quello generale di Nuxt: Cloudflare usa il
 *   più vicino all'indirizzo chiesto.
 * - Fa eseguire i redirect a Cloudflare, senza Worker (`_redirects`).
 * - Ferma il build se una pagina resta senza file ma wrangler.jsonc la rende irraggiungibile.
 * - Se ferma il build quando il risultato è già scritto, lo cancella: non resta nulla da pubblicare.
 *
 * Come funziona e come aggiungere una pagina dinamica: docs/PAGINE-STATICHE.md.
 */
import { rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineNuxtModule, useLogger } from '@nuxt/kit'
import { notFoundFile } from '../../shared/site/not-found.ts'
import { findMissingLegalPages, type RoutePage } from '../site/checks.ts'
import { loadSiteConfig } from '../site/load.ts'
import {
  findDynamicPages,
  findUnreachablePages,
  fixedPaths,
  isRedirected,
  mergeRedirects,
  pagePaths,
  redirectPages,
} from './checks.ts'

const DISCARDED = 'Il risultato del build è stato cancellato.'

export default defineNuxtModule({
  meta: { name: 'static-pages' },
  async setup(_options, nuxt) {
    const logger = useLogger('static-pages')
    const { site } = await loadSiteConfig(nuxt.options.rootDir)

    // Il crawler trova gli indirizzi delle pagine con un parametro e ferma il build su un link rotto.
    // Si accende qui e non in nuxt.config.ts: lì la riga appartiene alla base (docs/BASE-COMUNE.md)
    nuxt.options.nitro.prerender = { ...nuxt.options.nitro.prerender, crawlLinks: true }

    // Quello generale lo sa creare Nuxt (`experimental.prerenderErrorPages`), ma da solo non lo fa
    const notFoundFiles = ['/404.html', ...site.locales.map(notFoundFile)]

    let allPaths: string[] = []
    let missingLegalPages: string[] = []
    // Registrato per ultimo: le pagine hanno già i percorsi tradotti da @nuxtjs/i18n
    nuxt.hook('modules:done', () => {
      nuxt.hook('pages:resolved', (pages) => {
        allPaths = pagePaths(pages as RoutePage[])
        missingLegalPages = findMissingLegalPages(site, pages as RoutePage[]).map(
          (item) => item.split(' ', 1)[0]!,
        )
      })
    })

    nuxt.hook('nitro:init', (nitro) => {
      // In sviluppo e durante il prerender Nitro usa altri preset
      if (nitro.options.preset !== 'cloudflare-module') return

      /** Le pagine vere. "/" ha un file suo, che dipende da `rootPage` in site/site.ts */
      const sitePaths = () => {
        const redirects = redirectPages(nitro.options.routeRules)
        return allPaths.filter((path) => path !== '/' && !redirects.includes(path))
      }

      /**
       * Da chiamare quando il build si ferma dopo che Nitro ha iniziato a scrivere il risultato: le
       * pagine durante il prerender, alla fine anche il Worker. Come modules/site/ per i segnaposto
       * legali: ciò che un controllo ha rifiutato non deve restare su disco, dove un
       * `npx wrangler deploy` a mano lo pubblicherebbe.
       */
      const discardOutput = () => rmSync(nitro.options.output.dir, { recursive: true, force: true })

      nitro.hooks.hook('prerender:routes', (routes) => {
        for (const path of [...fixedPaths(sitePaths()), ...notFoundFiles]) routes.add(path)
        // Con il crawler acceso Nuxt chiede anche le pagine vuote che crea per i redirect, e ogni link
        // a un vecchio indirizzo ne aggiungerebbe una: file che nessuno riceverebbe mai
        nitro.options.prerender.ignore.push(isRedirected(nitro.options.routeRules))
        // Un sito vero non arriva fin qui: senza ALLOW_EXAMPLE_DATA lo ferma già modules/site/.
        // Nel template i link alle pagine legali da creare non sono un errore; tutti gli altri sì
        if (process.env.ALLOW_EXAMPLE_DATA === 'true') {
          nitro.options.prerender.ignore.push((path) => missingLegalPages.includes(path))
        }
      })

      nitro.hooks.hook('prerender:generate', (route) => {
        // Per queste pagine lo stato 404 è quello giusto: senza questa riga il build si fermerebbe
        if (notFoundFiles.includes(route.route) && route.error?.statusCode === 404) {
          delete route.error
        }
      })

      nitro.hooks.hook('prerender:done', async ({ prerenderedRoutes, failedRoutes }) => {
        // Il build si ferma già da solo e indica l'errore vero della pagina: qui sarebbe un altro.
        // Lo ferma Nuxt subito dopo questo aggancio, con le pagine riuscite già scritte
        if (failedRoutes.length > 0) {
          if (nitro.options.prerender.failOnError) {
            discardOutput()
            logger.warn(`Il prerender non è riuscito. ${DISCARDED}`)
          }
          return
        }
        // Solo le pagine: 404 e altri file (`/it/_payload.json`) sembrerebbero pagine con un parametro
        const files = prerenderedRoutes
          .filter(
            ({ route, fileName }) => fileName?.endsWith('.html') && !notFoundFiles.includes(route),
          )
          .map(({ route }) => route)
        const dynamicPages = findDynamicPages(sitePaths(), files)
        if (dynamicPages.length === 0) return
        // Caricato solo se serve: Wrangler è pesante
        const { readWranglerConfigs } = await import('../../scripts/lib/read-wrangler.ts')
        const environments = Object.entries(readWranglerConfigs()).map(
          ([env, config]) => [env, (config as { assets?: object }).assets ?? {}] as const,
        )
        const unreachable = findUnreachablePages(dynamicPages, Object.fromEntries(environments))
        if (unreachable.length === 0) return
        discardOutput()
        throw new Error(
          'Pagine non prerenderizzate, che il browser non potrebbe aprire:\n' +
            `${unreachable.map((item) => `  - ${item}`).join('\n')}\n` +
            'Con `not_found_handling: "404-page"` in wrangler.jsonc riceverebbero il 404 statico. ' +
            'Se la pagina ha un parametro, elenca i suoi indirizzi in nitro.prerender.routes o ' +
            'collegala da un’altra pagina. Se deve essere dinamica: docs/PAGINE-STATICHE.md\n' +
            DISCARDED,
        )
      })

      nitro.hooks.hook('compiled', async () => {
        const file = join(nitro.options.output.publicDir, '_redirects')
        const current = await readFile(file, 'utf8').catch(() => '')
        let merged: string
        try {
          merged = mergeRedirects(current, nitro.options.routeRules)
        } catch (error) {
          // Qui il risultato è completo e contiene il redirect rifiutato: nelle regole del Worker se
          // viene da `routeRules`, nella copia di `public/_redirects` se era una riga scritta a mano
          discardOutput()
          if (error instanceof Error) error.message += `\n${DISCARDED}`
          throw error
        }
        if (merged) await writeFile(file, merged)
      })
    })
  },
})
