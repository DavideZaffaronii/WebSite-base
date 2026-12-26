/**
 * Punto d'ingresso del Worker. Avvolge quello generato da Nitro per tre motivi:
 * 1. esportare le classi Durable Object di server/durable/, cosa che Nitro 2 non permette in modo
 *    ufficiale (con Nuxt 5 si userà `server.ts`: vedi docs/BASE-COMUNE.md);
 * 2. fermare le richieste non valide e le raffiche PRIMA che Nitro ne legga tutto il contenuto;
 * 3. mettere le intestazioni di sicurezza su ogni risposta, anche quelle che non passano da Nuxt.
 *
 * Lo collega modules/worker/. In `yarn dev` non è attivo: si prova con `yarn preview` e gli e2e.
 */
import nitroHandler from '#preset-entry'
import { limits, site } from '#site-server'
import type { ApiErrorCode } from '../shared/api-errors'
import type { LocaleCode } from '../shared/site/locales'
import { clientIpKey } from './utils/abuse/client-ip'
import { type PageStop, renderLimitedPage } from './utils/abuse/limited-page'
import { hashForLog, logEvent, splitNames } from './utils/abuse/log'
import { errorReply } from './utils/abuse/rejection'
import {
  checkRequestHead,
  findEndpoint,
  findPageBurst,
  findReadBurst,
  isReadMethod,
  normalizePathname,
  pathLocale,
  READ_METHODS,
  readBodyWithin,
  routedPathname,
  UNDECLARED_ENDPOINT,
} from './utils/abuse/request-guard'
import { resolveAppEnv } from './utils/app-env'
import { EnvError, getRuntimeEnv, type RuntimeEnv } from './utils/env'
import { finalizeResponse } from './utils/http/security-headers'

export * from '#durable-objects'

const reply = (error: ApiErrorCode, retryAfter?: number, status?: number) => {
  const { body, ...init } = errorReply(error, retryAfter, status)
  return Response.json(body, init)
}

/** Come rispondere a una lettura fermata: stesso stato e stesse intestazioni, cambia il contenuto */
type StopReply = (error: PageStop, retryAfter?: number) => Response

const pageReply =
  (locale: LocaleCode): StopReply =>
  (error, retryAfter) => {
    const { status, headers } = errorReply(error, retryAfter)
    return new Response(renderLimitedPage(error, locale), {
      status,
      headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
    })
  }

/** Lo chiede un browser che apre una pagina, non `fetch()` né gli altri programmi */
const acceptsHtml = (headers: Headers) =>
  (headers.get('Accept') ?? '').split(',').some((type) => {
    const [name = ''] = type.split(';', 1)
    return name.trim().toLowerCase() === 'text/html'
  })

const isApi = (name: string) => name.startsWith('/api/')

/** Configurazioni già controllate: un errore si registra una volta sola per istanza */
const checkedEnvs = new WeakMap<Env, RuntimeEnv | null>()

/** Controllo all'avvio. Con una configurazione non valida il sito resta visibile, senza invii. */
function checkEnv(env: Env): RuntimeEnv | null {
  const known = checkedEnvs.get(env)
  if (known !== undefined) return known
  let result: RuntimeEnv | null = null
  try {
    result = getRuntimeEnv(env)
  } catch (error) {
    // Con molte variabili insieme i nomi non stanno in un solo testo: una riga per parte
    const details = error instanceof EnvError ? splitNames(error.variables) : ['errore inatteso']
    for (const detail of details) logEvent({ event: 'config_error', detail })
  }
  checkedEnvs.set(env, result)
  return result
}

/** Livello 2: raffiche per IP e per endpoint. Se il controllo non funziona, la richiesta si ferma. */
async function checkBurst(
  env: Env,
  binding: string,
  key: string,
): Promise<'ok' | 'exceeded' | 'unavailable'> {
  try {
    const limiter = (env as unknown as Record<string, Env['BURST_LIMITER'] | undefined>)[binding]
    const { success } = await limiter!.limit({ key })
    return success ? 'ok' : 'exceeded'
  } catch {
    return 'unavailable'
  }
}

/**
 * Le sitemap sono file creati al build (`sitemap.zeroRuntime` in nuxt.config.ts) e Cloudflare li
 * serve senza passare di qui: al Worker arriva solo chi ne chiede una che non esiste. Si risponde
 * subito, senza far preparare a Nuxt una pagina di errore. Le altre route del modulo non ci sono
 * proprio: vedi modules/worker/index.ts.
 */
const SITEMAP_PREFIX = '/__sitemap__/'

/**
 * Cloudflare la inoltra com'è arrivata, quindi la scrive chi chiama. Nuxt e i suoi moduli le credono:
 * userebbero quel dominio negli indirizzi, e con un valore non valido risponderebbero 500. Il dominio
 * vero è in `request.url`.
 */
const FORWARDED_HOST = 'X-Forwarded-Host'

function withoutForwardedHost(request: Request): Request {
  if (!request.headers.has(FORWARDED_HOST)) return request
  const headers = new Headers(request.headers)
  headers.delete(FORWARDED_HOST)
  return new Request(request, { headers })
}

/**
 * `pathname` è quello della richiesta, com'è arrivato: le regole lo leggono come il router. `names` sono
 * le sue due forme (`routedPathname` e `normalizePathname`), per ciò che deve valere in entrambe.
 */
async function handle(
  request: Request,
  pathname: string,
  names: readonly string[],
  env: Env,
  context: WorkerContext,
): Promise<Response> {
  const { method, headers } = request
  if (names.some((name) => name.startsWith(SITEMAP_PREFIX))) {
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  }
  const runtimeEnv = checkEnv(env)
  const isRead = isReadMethod(method)
  // La regola di un endpoint viene prima: una lettura si conta una volta sola
  const endpointRule = isRead ? findReadBurst(pathname, limits.request) : null
  // Per una scrittura decide il gruppo solo se il percorso non è di un'API o di un endpoint dichiarato
  const mayBePage = isRead
    ? !endpointRule
    : !names.some(isApi) && findEndpoint(pathname, limits.request).endpoint === UNDECLARED_ENDPOINT
  const pageRule = mayBePage ? findPageBurst(pathname, limits.request.pages, site.locales) : null
  const readRule = isRead ? (endpointRule ?? pageRule) : null
  if (isRead && !readRule) return nitroHandler.fetch(request, env, context)

  const ipKey = clientIpKey(headers)
  const block = async (reason: string, response: Response) => {
    // Il percorso lo sceglie chi chiama: nel log va solo se è un endpoint dichiarato
    const declared = names.find((name) => name in limits.request.endpoints)
    const purpose = (readRule ?? pageRule)?.endpoint ?? declared ?? 'altro'
    const ip =
      runtimeEnv && ipKey ? await hashForLog(runtimeEnv.LOG_HMAC_KEY, ipKey, Date.now()) : undefined
    logEvent({ event: 'abuse_block', reason, purpose, ip })
    return response
  }

  /** Livello 2. Restituisce la risposta con cui fermare la richiesta, o `null` se può proseguire */
  const stopBurst = async (
    binding: string,
    name: string,
    periodSeconds: number,
    stop: StopReply = reply,
  ) => {
    if (!ipKey) return block('missing_ip', stop('rate_limited', periodSeconds))
    const burst = await checkBurst(env, binding, `${ipKey}|${name}`)
    if (burst === 'unavailable') return block('burst:unavailable', stop('unavailable'))
    if (burst === 'exceeded') return block('burst', stop('rate_limited', periodSeconds))
    return null
  }

  if (readRule) {
    // Un nome diverso da quello delle scritture: chi legge molto deve poter ancora inviare
    const { endpoint, readBurst } = readRule
    const name = `GET ${endpoint}`
    // Chi apre nel browser una pagina di un gruppo vede una pagina. Le API restano in JSON, e così le
    // regole degli endpoint: chi le ha dichiarate su una pagina non trova nulla di cambiato
    const asPage = pageRule !== null && acceptsHtml(headers) && !names.some(isApi)
    const stop = asPage
      ? pageReply(pathLocale(pathname, site.locales) ?? site.defaultLocale)
      : reply
    const stopped = await stopBurst(readBurst.binding, name, readBurst.periodSeconds, stop)
    return stopped ?? nitroHandler.fetch(request, env, context)
  }

  // Nuxt rende una pagina con qualunque metodo: una scrittura la leggerebbe fuori dal conto del gruppo
  if (pageRule) {
    const refused = reply('invalid', undefined, 405)
    refused.headers.set('Allow', READ_METHODS.join(', '))
    return block('request:method', refused)
  }

  const guard = checkRequestHead(
    { method, pathname, headers },
    { request: limits.request, site, appEnv: resolveAppEnv(env.APP_ENV) },
  )
  if (!guard.ok) {
    return block(`request:${guard.reason}`, reply('invalid', undefined, guard.status))
  }
  if (!runtimeEnv) return reply('unavailable')
  const { burstBinding } = guard.policy
  const stopped = await stopBurst(burstBinding, guard.endpoint, limits.burst.periodSeconds)
  if (stopped) return stopped

  const body = await readBodyWithin(request.body, guard.policy.maxBodyBytes)
  if (!body) return block('request:body_size', reply('invalid', undefined, 413))
  return nitroHandler.fetch(new Request(request, { body }), env, context)
}

export default {
  ...nitroHandler,
  async fetch(request: Request, env: Env, context: WorkerContext): Promise<Response> {
    const { pathname } = new URL(request.url)
    const names = [routedPathname(pathname), normalizePathname(pathname)] as const
    const response = await handle(withoutForwardedHost(request), pathname, names, env, context)
    // Risposta di un'API se lo è in una delle due forme: `/api/%2F` lo è per il router, che decide
    // quale gestore risponde, `//api/a` per chi unisce le barre
    const named = names.find(isApi) ?? names[0]
    return finalizeResponse(named, response, resolveAppEnv(env.APP_ENV))
  },
}
