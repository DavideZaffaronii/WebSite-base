import { cspDirectives, securityHeaders } from '#site-server'
import { serializeCsp } from '../../../shared/security/csp'
import type { AppEnv } from '../app-env'

export const CSP_HEADER = 'Content-Security-Policy'

/**
 * Una route può sostituirle con valori propri: es. `Referrer-Policy: no-referrer` su una pagina con un
 * token nell'indirizzo, o `default-src 'none'; sandbox` su un file caricato da un utente.
 */
const ROUTE_HEADERS = [CSP_HEADER, 'Referrer-Policy']
const HTML = /^(?:text\/html|application\/xhtml\+xml)\b/i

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
  const isError = response.status >= 400
  // Negli errori i valori presenti sono quelli generici di Nitro, non una scelta della route. Fa
  // eccezione la CSP con gli hash degli script, scritta da Nuxt per la pagina di errore del sito
  const hasScriptHashes = result.headers.get(CSP_HEADER)?.includes("'sha256-") ?? false
  const keepsOwn = (name: string) =>
    ROUTE_HEADERS.includes(name) && (!isError || (name === CSP_HEADER && hasScriptHashes))
  for (const [name, value] of Object.entries(buildSecurityHeaders())) {
    if (!keepsOwn(name) || !result.headers.has(name)) result.headers.set(name, value)
  }
  // Nuxt la scrive sulle pagine che renderizza: dire a chi attacca quale software cercare non serve
  result.headers.delete('X-Powered-By')
  // Un errore non resta in cache: Nitro mette le regole del percorso (es. un anno per `/_nuxt/`) anche
  // quando il file non c'è, e chi lo riceve non vedrebbe più quello vero
  const isApi = pathname.startsWith('/api/')
  // Una pagina resa qui può contenere i dati di chi la chiede: senza un'indicazione non la conservano né
  // il browser né una cache in mezzo. Vale anche per i redirect, che portano dove decide la richiesta.
  // Una route può scegliere altro, con `routeRules` o `setResponseHeader`
  const isPage = HTML.test(result.headers.get('Content-Type') ?? '')
  const isUndeclared = (isApi || isPage) && !result.headers.has('Cache-Control')
  if (isError || isUndeclared || (isApi && !response.ok)) {
    result.headers.set('Cache-Control', 'no-store')
  }
  if (appEnv === 'preview') result.headers.set('X-Robots-Tag', 'noindex')
  return result
}
