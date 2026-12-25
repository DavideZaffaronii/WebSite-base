/**
 * Avvia il sito compilato con un Worker "spia" al posto di quello vero: risponde a tutto con una
 * intestazione riconoscibile, quindi si vede con certezza quali richieste lo invocano, cioè quali
 * contano nella quota. File statici e regole sono quelli veri (.output/public e wrangler.jsonc).
 *
 * È scritto in .wrangler/ al momento del test: non entra mai nel build.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { request, type IncomingHttpHeaders } from 'node:http'
import { resolve } from 'node:path'
import { text } from 'node:stream/consumers'
import { experimental_readRawConfig, unstable_startWorker } from 'wrangler'
import { findDurableClasses } from '../../scripts/lib/durable-classes.ts'

const DIRECTORY = resolve('.wrangler/spy')
const SPY_HEADER = 'x-spy-worker'

interface SpyOptions {
  /** Ambiente di wrangler.jsonc, vuoto per quello locale */
  env?: string
  /** Sostituisce opzioni di `assets`, per provare configurazioni diverse da quella del progetto */
  assets?: Record<string, unknown>
}

interface RequestOptions {
  method?: string
  /** Come un browser che apre l'indirizzo; altrimenti come un bot o uno script */
  navigate?: boolean
}

export interface SpyResponse {
  status: number
  headers: IncomingHttpHeaders
  body: string
  /** Vero se la richiesta è arrivata al Worker */
  reachedWorker: boolean
}

function writeSpy(): string {
  // wrangler.jsonc pretende le classi Durable Object del progetto
  const classes = findDurableClasses('.').map(
    ({ className }) => `export class ${className} extends DurableObject {}`,
  )
  const file = resolve(DIRECTORY, 'worker.mjs')
  mkdirSync(DIRECTORY, { recursive: true })
  writeFileSync(
    file,
    [
      "import { DurableObject } from 'cloudflare:workers'",
      ...classes,
      `export default { fetch: () => new Response('spia', { headers: { '${SPY_HEADER}': '1' } }) }`,
    ].join('\n'),
  )
  return file
}

function writeConfig(assets: Record<string, unknown>): string {
  const { rawConfig } = experimental_readRawConfig({ config: 'wrangler.jsonc' })
  const directory = resolve(rawConfig.assets?.directory ?? '.output/public')
  const file = resolve(DIRECTORY, 'wrangler.json')
  writeFileSync(
    file,
    JSON.stringify({ ...rawConfig, assets: { ...rawConfig.assets, directory, ...assets } }),
  )
  return file
}

export async function startSpy({ env = '', assets }: SpyOptions = {}) {
  const entrypoint = writeSpy()
  const worker = await unstable_startWorker({
    config: assets ? writeConfig(assets) : 'wrangler.jsonc',
    entrypoint,
    env,
    // Porta 0: la sceglie il sistema tra quelle libere
    dev: {
      server: { hostname: '127.0.0.1', port: 0 },
      inspector: false,
      logLevel: 'error',
      persist: false,
    },
  })
  await worker.ready
  const { origin } = await worker.url

  return {
    // `fetch` di Node non va bene: scrive da sé Sec-Fetch-Mode, che qui è ciò che si vuole provare
    get: (path: string, { method = 'GET', navigate = false }: RequestOptions = {}) =>
      new Promise<SpyResponse>((done, fail) => {
        const headers = navigate ? { 'Sec-Fetch-Mode': 'navigate' } : {}
        // `path` a parte: dentro l'indirizzo Node lo riscriverebbe (`/\x` diventerebbe `//x`)
        request(origin, { path, method, headers }, (response) => {
          text(response).then(
            (body) =>
              done({
                status: response.statusCode ?? 0,
                headers: response.headers,
                body,
                reachedWorker: SPY_HEADER in response.headers,
              }),
            fail,
          )
        })
          .once('error', fail)
          .end()
      }),
    stop: () => worker.dispose(),
  }
}

export type Spy = Awaited<ReturnType<typeof startSpy>>
