/**
 * Livello 0: controlli sulla richiesta prima di leggerne il contenuto. Vale per ogni richiesta che
 * modifica dati, qualunque sia l'endpoint: lo applica server/worker-entry.ts, quindi nessun
 * endpoint può dimenticarlo. Regole per endpoint: `request` in site/limits.ts.
 */
import type { EndpointPolicy, Limits, ReadBurst } from '../../../shared/site/limits-schema'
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

export const READ_METHODS = ['GET', 'HEAD']
const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE']
const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/

export const isReadMethod = (method: string) => READ_METHODS.includes(method)

/**
 * Il percorso come lo legge il router di Nitro (h3 e radix3), che sceglie il gestore: le regole vanno
 * cercate su questo, altrimenti basta scrivere l'indirizzo in un altro modo per arrivare allo stesso
 * gestore con le regole di un altro percorso, o senza.
 * - Una decodifica sola, in cui `%2F` e `%25` restano come sono: `/api/ordini/%2F` è un ordine di nome
 *   `%2F`, non `/api/ordini`.
 * - La query si cerca dopo aver decodificato: `/api/contact%3Fa` è `/api/contact`.
 * - Si toglie una sola barra finale: `/api/ordini//` è un ordine con il nome vuoto.
 */
export function routedPathname(pathname: string): string {
  let path = pathname
  try {
    path = decodeURIComponent(pathname.replace(/%25/g, '%2525').replace(/%2f/gi, '%252F'))
  } catch {
    // Codifica non valida: h3 usa il testo com'è
  }
  const [beforeQuery = ''] = path.split('?', 1)
  return beforeQuery.replace(/(?<=.)\/$/, '')
}

/**
 * Forma larga, per gli indirizzi che il router non riconosce: `//api/contact` e `/api%2Fcontact` si
 * trattano comunque come `/api/contact`, perché Cloudflare può unire le barre prima del Worker.
 */
export function normalizePathname(pathname: string): string {
  let path = pathname
  try {
    path = decodeURIComponent(pathname)
  } catch {
    // Codifica non valida: resta il testo com'è
  }
  const [beforeQuery = ''] = path.split('?', 1)
  return beforeQuery.replace(/\/{2,}/g, '/').replace(/(?<=.)\/$/, '')
}

/**
 * Nome con cui si contano le raffiche dei percorsi senza una regola. Non inizia con `/`, quindi non
 * coincide con nessun endpoint dichiarabile in site/limits.ts.
 */
export const UNDECLARED_ENDPOINT = '*'

/** Le regole delle scritture e degli endpoint: chi le usa non ha bisogno dei gruppi di pagine */
type EndpointRules = Pick<Limits['request'], 'defaults' | 'endpoints'>

/** `/api/a/**` comprende ciò che sta sotto `/api/a/`, non `/api/a` */
const matches = (pattern: string, path: string) =>
  pattern === path || (pattern.endsWith('/**') && path.startsWith(pattern.slice(0, -2)))

/**
 * Regole che valgono per un percorso: quella esatta, poi quelle `/**` dalla più specifica. `pathname` è
 * quello della richiesta, com'è arrivato: conta la forma che legge il router, e solo se lì non c'è
 * nessuna regola quella larga.
 */
function matchingRules(pathname: string, endpoints: EndpointRules['endpoints']) {
  const rulesFor = (path: string) =>
    Object.entries(endpoints)
      .filter(([pattern]) => matches(pattern, path))
      .sort(([a], [b]) => Number(b === path) - Number(a === path) || b.length - a.length)
  const routed = rulesFor(routedPathname(pathname))
  return routed.length > 0 ? routed : rulesFor(normalizePathname(pathname))
}

/**
 * Regola del percorso esatto, poi quella `/**` più specifica, poi i valori predefiniti. `endpoint` è
 * il nome con cui contare le raffiche: la regola trovata, così `/api/ordini/1` e `/api/ordini/2`
 * non hanno contatori separati. Senza una regola il nome è uno solo per tutti i percorsi: il
 * percorso lo sceglie chi chiama e, usato come nome, darebbe un contatore nuovo a ogni richiesta.
 */
export function findEndpoint(
  pathname: string,
  { defaults, endpoints }: EndpointRules,
): { endpoint: string; policy: EndpointPolicy } {
  const [match] = matchingRules(pathname, endpoints)
  return match
    ? { endpoint: match[0], policy: match[1] }
    : { endpoint: UNDECLARED_ENDPOINT, policy: defaults }
}

/**
 * Se il router porta davvero questo percorso a un endpoint dichiarato. Non basta la forma larga: nessun
 * gestore riceve `/area//invio`, e se `/area/**` ha una pagina la risposta sarebbe quella pagina.
 */
export const isDeclaredEndpoint = (
  pathname: string,
  { endpoints }: Pick<EndpointRules, 'endpoints'>,
): boolean => Object.keys(endpoints).some((pattern) => matches(pattern, routedPathname(pathname)))

/**
 * Limite di raffiche per le letture di un percorso, o `null` se nessuna regola ne dichiara uno. Vale
 * la più specifica tra quelle che lo dichiarano: una regola scritta solo per i suoi contenuti (es.
 * `/api/account/foto`) non toglie il limite che `/api/account/**` ha messo.
 */
export function findReadBurst(
  pathname: string,
  { endpoints }: Pick<EndpointRules, 'endpoints'>,
): { endpoint: string; readBurst: NonNullable<EndpointPolicy['readBurst']> } | null {
  for (const [endpoint, { readBurst }] of matchingRules(pathname, endpoints)) {
    if (readBurst) return { endpoint, readBurst }
  }
  return null
}

/**
 * Inizio del nome con cui si contano le letture di un gruppo di pagine. Non inizia con `/`, quindi non
 * coincide con nessun endpoint dichiarabile.
 */
export const PAGE_GROUP_PREFIX = 'pages:'

/** `/it/account` → `/account`, `/it` → `/`. Un percorso senza una lingua davanti resta com'è. */
function withoutLocale(path: string, locales: readonly string[]): string {
  const [, first = '', ...rest] = path.split('/')
  return locales.includes(first) ? `/${rest.join('/')}` : path
}

/** Lingua con cui inizia un percorso (`/en/account` → `en`), o `null`. Serve solo a scegliere un testo. */
export function pathLocale<Locale extends string>(
  pathname: string,
  locales: readonly Locale[],
): Locale | null {
  const [, first] = normalizePathname(pathname).split('/')
  return locales.find((locale) => locale === first) ?? null
}

/**
 * Limite di raffiche del gruppo di pagine a cui appartiene un percorso (`request.pages`), o `null`.
 * `endpoint` è il nome con cui contare: quello del gruppo, così tutte le sue pagine e tutte le lingue
 * hanno un contatore solo.
 *
 * Le pagine le sceglie il router di Vue, non quello di Nitro: come legga ogni forma dell'indirizzo
 * dipende dalla pagina. Qui basta quindi che il percorso corrisponda in una delle due forme, con o
 * senza la lingua: contare una richiesta in più costa meno che lasciarne passare una senza limite.
 * Tra più gruppi vale il percorso esatto, poi quello `/**` più specifico: quello che copre il tratto
 * più lungo dell'indirizzo. La lingua tolta per trovarlo fa parte di quel tratto: `/u/**` trovato in
 * `/it/u/1` copre `/it/u/`, più di `/it/**`. A parità vale il percorso scritto con la lingua.
 */
export function findPageBurst(
  pathname: string,
  pages: Limits['request']['pages'],
  locales: readonly string[],
): { endpoint: string; readBurst: ReadBurst } | null {
  const groups = Object.entries(pages)
  if (groups.length === 0) return null
  const forms = [routedPathname(pathname), normalizePathname(pathname)].flatMap((path) => {
    const bare = withoutLocale(path, locales)
    return [
      { path, skipped: 0 },
      { path: bare, skipped: path.length - bare.length },
    ]
  })
  const [found] = groups
    .flatMap(([name, { paths, readBurst }]) =>
      paths.flatMap((pattern) => {
        const skipped = forms
          .filter(({ path }) => matches(pattern, path))
          .map((form) => form.skipped)
        return skipped.length > 0
          ? [{ name, pattern, readBurst, covered: pattern.length + Math.max(...skipped) }]
          : []
      }),
    )
    .sort(
      (a, b) =>
        Number(a.pattern.endsWith('/**')) - Number(b.pattern.endsWith('/**')) ||
        b.covered - a.covered ||
        b.pattern.length - a.pattern.length,
    )
  return found
    ? { endpoint: `${PAGE_GROUP_PREFIX}${found.name}`, readBurst: found.readBurst }
    : null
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
  context: { request: EndpointRules; site: Site; appEnv: AppEnv },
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
