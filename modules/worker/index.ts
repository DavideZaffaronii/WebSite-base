/**
 * Adatta l'output di Nitro a Cloudflare Workers:
 * - sostituisce il punto d'ingresso con server/worker-entry.ts, che esporta i Durable Object;
 * - scrive le intestazioni di sicurezza dei file statici in `_headers`;
 * - con `rootPage: 'static'` crea la pagina "/" statica.
 *
 * Tecnica non ufficiale, isolata in questo modulo: Nitro 2 non permette di esportare classi proprie
 * dal Worker. Con Nuxt 5 / Nitro 3 si potrà usare `server.ts` (docs/BASE-COMUNE.md).
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { defineNuxtModule } from '@nuxt/kit'
import type { Nitro } from 'nitropack/types'
import { findDurableClasses } from '../../scripts/lib/durable-classes.ts'
import { serializeCsp } from '../../shared/security/csp.ts'
import { prerenderedScriptHashes } from '../../shared/security/prerendered-hashes.ts'
import { loadSiteConfig } from '../site/load.ts'
import { serverSiteData } from '../site/site-data.ts'
import { WORKERS_DEV_ORIGIN, mergeHeadersFile } from './headers-file.ts'
import { ROOT_SCRIPT_PATH, renderRootPage, renderRootScript } from './root-page.ts'

function replaceEntry(nitro: Nitro, rootDir: string) {
  const { options } = nitro
  options.alias['#preset-entry'] = options.entry
  options.entry = resolve(rootDir, 'server/worker-entry.ts')

  const files = new Set(findDurableClasses(rootDir).map(({ file }) => file))
  options.virtual['#durable-objects'] = [...files]
    .map((file) => `export * from ${JSON.stringify(file)}`)
    .join('\n')

  const [nuxtErrorHandler, ...rest] = [options.errorHandler].flat()
  if (!nuxtErrorHandler) throw new Error('Gestore degli errori di Nuxt non trovato')
  options.alias['#nuxt-error-handler'] = nuxtErrorHandler
  options.errorHandler = [
    resolve(rootDir, 'server/error-handler.ts'),
    ...rest.filter((handler) => handler !== undefined),
  ]
}

/**
 * Con `sitemap.zeroRuntime` le sitemap sono file creati al build, ma il modulo lascia nel Worker le sue
 * route, che a runtime sanno solo rispondere 500 con un messaggio interno. Ci arriva chi chiede il file
 * in un'altra forma (`/sitemap_index.xml/`, `%73itemap…`): senza quelle route è un indirizzo che non
 * esiste, comunque sia scritto. Il prerender ha un elenco suo e le usa come sempre.
 */
const BUILD_ONLY_HANDLER = /[\\/]__zero-runtime[\\/]/

export const runtimeHandlers = <T extends { handler?: string }>(handlers: readonly T[]): T[] =>
  handlers.filter(({ handler }) => !BUILD_ONLY_HANDLER.test(handler ?? ''))

/**
 * Nitro traduce `swr: 60` in `cache: { swr: true, maxAge: 60 }` ma lascia anche `swr`, e Nuxt 4.7 scrive
 * nel pacchetto la stessa chiave per tutt'e due: un oggetto con `payload` ripetuto, che fa fallire
 * `yarn cf:check` per un avviso di Wrangler. Tradotta la scorciatoia, l'originale non serve più.
 */
export const withoutSwrShorthand = <T extends { cache?: unknown; swr?: unknown }>(
  routeRules: Record<string, T>,
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(routeRules).map(([route, { swr, ...rule }]) => [
      route,
      (rule.cache === undefined ? { ...rule, swr } : rule) as T,
    ]),
  )

interface OutputFile {
  type: string
  isEntry?: boolean
  exports?: string[]
}

/** Senza queste classi le quote non funzionerebbero: meglio fermare il build. */
export function assertDurableExports(classNames: string[]) {
  return {
    name: 'assert-durable-exports',
    generateBundle(_options: unknown, bundle: Record<string, OutputFile>) {
      const entry = Object.values(bundle).find(({ type, isEntry }) => type === 'chunk' && isEntry)
      const missing = classNames.filter((className) => !entry?.exports?.includes(className))
      if (missing.length === 0) return
      throw new Error(
        `Classi Durable Object non esportate dal Worker compilato: ${missing.join(', ')}. ` +
          'Vedi modules/worker/index.ts',
      )
    },
  }
}

export default defineNuxtModule({
  meta: { name: 'worker' },
  async setup(_options, nuxt) {
    const { rootDir } = nuxt.options
    const { site, ...config } = await loadSiteConfig(rootDir)
    const { cspDirectives, securityHeaders } = serverSiteData({ site, ...config })

    nuxt.hook('nitro:init', (nitro) => {
      // In sviluppo e durante il prerender Nitro usa altri preset
      if (nitro.options.preset !== 'cloudflare-module') return
      replaceEntry(nitro, rootDir)
      nitro.options.handlers = runtimeHandlers(nitro.options.handlers)
      nitro.options.routeRules = withoutSwrShorthand(nitro.options.routeRules)
      nitro.hooks.hook('rollup:before', (_nitro, config) => {
        const classNames = findDurableClasses(rootDir).map(({ className }) => className)
        config.plugins = [config.plugins, assertDurableExports(classNames)]
      })

      // Registrato qui, si esegue dopo che il preset ha scritto il suo `_headers`
      nitro.hooks.hook('compiled', async () => {
        const { publicDir } = nitro.options.output
        const headersFile = join(publicDir, '_headers')
        const hashes = [...prerenderedScriptHashes()].sort()
        await writeFile(
          headersFile,
          mergeHeadersFile(await readFile(headersFile, 'utf8').catch(() => ''), {
            headers: {
              ...securityHeaders,
              'Content-Security-Policy': serializeCsp(cspDirectives, hashes),
            },
            noindexOrigins: [
              WORKERS_DEV_ORIGIN,
              ...(site.previewDomain ? [`https://${site.previewDomain}`] : []),
            ],
          }),
        )

        if (site.rootPage === 'static') {
          await writeFile(join(publicDir, 'index.html'), renderRootPage(site))
          await writeFile(join(publicDir, ROOT_SCRIPT_PATH), renderRootScript(site))
        }
      })
    })
  },
})
