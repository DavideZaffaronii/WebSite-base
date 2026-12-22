import { cspDirectives, securityHeaders } from '#site-server'
import { serializeCsp } from '../../../shared/security/csp'
import type { AppEnv } from '../app-env'

export const CSP_HEADER = 'Content-Security-Policy'

/**
 * Una route può sostituirle con valori propri: es. `Referrer-Policy: no-referrer` su una pagina con un
 * token nell'indirizzo, o `default-src 'none'; sandbox` su un file caricato da un utente.
 */
const ROUTE_HEADERS = [CSP_HEADER, 'Referrer-Policy']

/** Intestazioni di ogni risposta del Worker. Gli hash servono solo alle pagine HTML. */
export function buildSecurityHeaders(scriptHashes: readonly string[] = []): Record<string, string> {
  return { ...securityHeaders, [CSP_HEADER]: serializeCsp(cspDirectives, scriptHashes) }
}

/**
 * Ultimo passaggio su ogni risposta del Worker, comprese quelle che non passano da Nuxt (richieste
 * rifiutate, file mancanti) e gli errori JSON, ai quali Nitro mette intestazioni proprie.
 */
export function finalizeResponse(pathname: string, response: Response, appEnv: AppEnv): Response {
  // 101: passaggio a WebSocket, la risposta non si può ricreare
  if (response.status === 101) return response
  const result = new Response(response.body, response)
  // Negli errori i valori presenti sono quelli generici di Nitro, non una scelta della route. Fa
  // eccezione la CSP con gli hash degli script, scritta da Nuxt per la pagina di errore del sito
  const hasScriptHashes = result.headers.get(CSP_HEADER)?.includes("'sha256-") ?? false
  const keepsOwn = (name: string) =>
    ROUTE_HEADERS.includes(name) &&
    (response.status < 400 || (name === CSP_HEADER && hasScriptHashes))
  for (const [name, value] of Object.entries(buildSecurityHeaders())) {
    if (!keepsOwn(name) || !result.headers.has(name)) result.headers.set(name, value)
  }
  // Nuxt la scrive sulle pagine che renderizza: dire a chi attacca quale software cercare non serve
  result.headers.delete('X-Powered-By')
  const isApi = pathname.startsWith('/api/')
  if (isApi && (!response.ok || !result.headers.has('Cache-Control'))) {
    result.headers.set('Cache-Control', 'no-store')
  }
  // Un file mancante non deve restare in cache un anno come se esistesse
  if (pathname.startsWith('/_nuxt/') && !response.ok)
    result.headers.set('Cache-Control', 'no-store')
  if (appEnv === 'preview') result.headers.set('X-Robots-Tag', 'noindex')
  return result
}
