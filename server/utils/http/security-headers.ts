import { cspDirectives, securityHeaders } from '#site-server'
import { serializeCsp } from '../../../shared/security/csp'
import { LOCALE_COOKIE_NAME } from '../../../shared/site/cookies'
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
 * Un 304 non è un errore: dice al browser che la copia che ha va ancora bene, e le intestazioni che
 * porta sostituiscono quelle della copia. Cache-Control resta quindi quello della route, e le due che
 * cambiano da una risposta all'altra si tolgono: chi risponde 304 non rifà la pagina, perciò qui la CSP
 * sarebbe quella senza gli hash degli script, che nella copia smetterebbero di funzionare.
 */
function finalizeNotModified(response: Response): Response {
  const result = new Response(null, response)
  for (const [name, value] of Object.entries(securityHeaders)) result.headers.set(name, value)
  for (const name of [...ROUTE_HEADERS, 'X-Powered-By']) result.headers.delete(name)
  return result
}

/**
 * Ultimo passaggio su ogni risposta del Worker, comprese quelle che non passano da Nuxt (richieste
 * rifiutate, file mancanti) e gli errori JSON, ai quali Nitro mette intestazioni proprie.
 */
export function finalizeResponse(pathname: string, response: Response, appEnv: AppEnv): Response {
  // 101: passaggio a WebSocket, la risposta non si può ricreare
  if (response.status === 101) return response
  const result =
    response.status === 304 ? finalizeNotModified(response) : finalizeContent(pathname, response)
  if (appEnv === 'preview') result.headers.set('X-Robots-Tag', 'noindex')
  return result
}

/**
 * Un errore non è una pagina del sito. Chi lo genera però lo tratta come tale: @nuxtjs/i18n ricorda la
 * lingua a ogni pagina che Nuxt rende (due volte, perché dopo quella richiesta rende quella di errore),
 * anche a chi ha chiesto un file; @nuxtjs/robots scrive l'indicazione del percorso prima di sapere se la
 * pagina esiste. Gli altri cookie restano: un 401 può dover chiudere una sessione scaduta.
 */
function finalizeError(headers: Headers) {
  const cookies = headers.getSetCookie()
  headers.delete('Set-Cookie')
  for (const cookie of cookies) {
    if (!cookie.startsWith(`${LOCALE_COOKIE_NAME}=`)) headers.append('Set-Cookie', cookie)
  }
  headers.set('X-Robots-Tag', 'noindex')
}

function finalizeContent(pathname: string, response: Response): Response {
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
  if (isError) finalizeError(result.headers)
  // Un errore non resta in cache: Nitro mette le regole del percorso (es. un anno per `/_nuxt/`) anche
  // quando il file non c'è, e chi lo riceve non vedrebbe più quello vero
  const isApi = pathname.startsWith('/api/')
  // Una pagina resa qui può contenere i dati di chi la chiede: senza un'indicazione non la conservano né
  // il browser né una cache in mezzo. Vale anche per i redirect, che portano dove decide la richiesta:
  // si riconoscono da `Location`, perché `Response.redirect()` non ha un corpo né un Content-Type, e
  // un 301 senza indicazioni il browser lo ricorda per sempre.
  // Una route può scegliere altro, con `routeRules` o `setResponseHeader`
  const isRedirect =
    response.status >= 300 && response.status < 400 && result.headers.has('Location')
  const isPage = isRedirect || HTML.test(result.headers.get('Content-Type') ?? '')
  const isUndeclared = (isApi || isPage) && !result.headers.has('Cache-Control')
  if (isError || isUndeclared || (isApi && !response.ok)) {
    result.headers.set('Cache-Control', 'no-store')
  }
  return result
}
