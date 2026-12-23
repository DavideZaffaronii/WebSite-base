/**
 * Livello 0: controlli sulla richiesta prima di leggerne il contenuto. Vale per ogni richiesta che
 * modifica dati, qualunque sia l'endpoint: lo applica server/worker-entry.ts, quindi nessun
 * endpoint può dimenticarlo. Regole per endpoint: `request` in site/limits.ts.
 */
import type { EndpointPolicy, Limits } from '../../../shared/site/limits-schema'
import type { Site } from '../../../shared/site/site-schema'
import type { AppEnv } from '../app-env'

export type RequestRejection = 'method' | 'origin' | 'content_type' | 'body_size'

export interface RequestHead {
  method: string
  pathname: string
  headers: Headers
}

export type GuardResult =
  | { ok: true; endpoint: string; policy: EndpointPolicy }
  | { ok: false; status: 403 | 405 | 413 | 415; reason: RequestRejection }

const READ_METHODS = ['GET', 'HEAD']
const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE']
const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/

export const isReadMethod = (method: string) => READ_METHODS.includes(method)

/**
 * `/api/contact/`, `//api/contact` e `/api/%63ontact` sono lo stesso endpoint di `/api/contact`: h3
 * decodifica il percorso prima di scegliere l'endpoint, quindi va fatto anche qui.
 */
export function normalizePathname(pathname: string): string {
  let path = pathname
  try {
    path = decodeURIComponent(pathname)
  } catch {
    // Codifica non valida: h3 usa il testo com'è
  }
  return path.replace(/\/{2,}/g, '/').replace(/(?<=.)\/$/, '')
}

/**
 * Nome con cui si contano le raffiche dei percorsi senza una regola. Non inizia con `/`, quindi non
 * coincide con nessun endpoint dichiarabile in site/limits.ts.
 */
export const UNDECLARED_ENDPOINT = '*'

/** Regole che valgono per un percorso: quella esatta, poi quelle `/**` dalla più specifica. */
function matchingRules(pathname: string, endpoints: Limits['request']['endpoints']) {
  const path = normalizePathname(pathname)
  return Object.entries(endpoints)
    .filter(
      ([pattern]) =>
        pattern === path || (pattern.endsWith('/**') && path.startsWith(pattern.slice(0, -2))),
    )
    .sort(([a], [b]) => Number(b === path) - Number(a === path) || b.length - a.length)
}

/**
 * Regola del percorso esatto, poi quella `/**` più specifica, poi i valori predefiniti. `endpoint` è
 * il nome con cui contare le raffiche: la regola trovata, così `/api/ordini/1` e `/api/ordini/2`
 * non hanno contatori separati. Senza una regola il nome è uno solo per tutti i percorsi: il
 * percorso lo sceglie chi chiama e, usato come nome, darebbe un contatore nuovo a ogni richiesta.
 */
export function findEndpoint(
  pathname: string,
  { defaults, endpoints }: Limits['request'],
): { endpoint: string; policy: EndpointPolicy } {
  const [match] = matchingRules(pathname, endpoints)
  return match
    ? { endpoint: match[0], policy: match[1] }
    : { endpoint: UNDECLARED_ENDPOINT, policy: defaults }
}

/**
 * Limite di raffiche per le letture di un percorso, o `null` se nessuna regola ne dichiara uno. Vale
 * la più specifica tra quelle che lo dichiarano: una regola scritta solo per i suoi contenuti (es.
 * `/api/account/foto`) non toglie il limite che `/api/account/**` ha messo.
 */
export function findReadBurst(
  pathname: string,
  { endpoints }: Limits['request'],
): { endpoint: string; readBurst: NonNullable<EndpointPolicy['readBurst']> } | null {
  for (const [endpoint, { readBurst }] of matchingRules(pathname, endpoints)) {
    if (readBurst) return { endpoint, readBurst }
  }
  return null
}

export function isAllowedOrigin(origin: string, site: Site, appEnv: AppEnv): boolean {
  if (appEnv === 'development' && LOCAL_ORIGIN.test(origin)) return true
  const domains = [site.domain, ...site.additionalDomains]
  if (appEnv === 'preview' && site.previewDomain) domains.push(site.previewDomain)
  return domains.some((domain) => origin === `https://${domain}`)
}

function hasTrustedOrigin(headers: Headers, site: Site, appEnv: AppEnv): boolean {
  const origin = headers.get('Origin')
  // Senza Origin decide il browser, che non lascia falsificare Sec-Fetch-Site alle pagine
  if (origin === null) return headers.get('Sec-Fetch-Site') === 'same-origin'
  return isAllowedOrigin(origin, site, appEnv)
}

export function checkRequestHead(
  { method, pathname, headers }: RequestHead,
  context: { request: Limits['request']; site: Site; appEnv: AppEnv },
): GuardResult {
  const { endpoint, policy } = findEndpoint(pathname, context.request)
  if (isReadMethod(method)) return { ok: true, endpoint, policy }
  if (!WRITE_METHODS.includes(method)) return { ok: false, status: 405, reason: 'method' }

  if (policy.origin === 'same-site' && !hasTrustedOrigin(headers, context.site, context.appEnv)) {
    return { ok: false, status: 403, reason: 'origin' }
  }

  const contentType = headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() ?? ''
  const mayBeEmpty = method === 'DELETE' && !contentType
  if (!mayBeEmpty && !policy.contentTypes.some((allowed) => allowed === contentType)) {
    return { ok: false, status: 415, reason: 'content_type' }
  }

  // Controllo rapido: la dimensione dichiarata può mancare o mentire, quella vera si conta leggendo
  if (Number(headers.get('Content-Length') ?? 0) > policy.maxBodyBytes) {
    return { ok: false, status: 413, reason: 'body_size' }
  }
  return { ok: true, endpoint, policy }
}

/** Legge il body contando i byte ricevuti; oltre il massimo smette subito e restituisce null. */
export async function readBodyWithin(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!body) return new Uint8Array()
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
