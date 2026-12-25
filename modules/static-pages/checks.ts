import type { RoutePage } from '../site/checks.ts'

/** Le sole opzioni di `assets` (wrangler.jsonc) che decidono chi risponde a un indirizzo */
export interface AssetRouting {
  not_found_handling?: string
  run_worker_first?: boolean | string[]
}

/** Percorsi completi delle pagine, comprese quelle annidate. */
export function pagePaths(pages: readonly RoutePage[], parent = ''): string[] {
  const paths = pages.flatMap((page) => {
    const path = page.path.startsWith('/') ? page.path : `${parent}/${page.path}`
    const own = path.length > 1 ? path.replace(/\/$/, '') : path
    return [own, ...pagePaths(page.children ?? [], own)]
  })
  return [...new Set(paths)]
}

const hasParameters = (path: string) => path.includes(':')

/** Pagine con un indirizzo solo: si prerenderizzano anche se nessun link le raggiunge. */
export const fixedPaths = (paths: readonly string[]) => paths.filter((path) => !hasParameters(path))

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Riconosce gli indirizzi di una pagina con parametri: `/it/blog/:slug()`, `/it/:slug(.*)*`. */
function routePattern(route: string): RegExp {
  const pattern = route
    .split('/')
    .slice(1)
    .map((segment) => {
      if (!hasParameters(segment)) return `/${escapeRegExp(segment)}`
      if (/\*$/.test(segment)) return '(?:/.*)?'
      if (/\+$|\(\.\*\)/.test(segment)) return '/.+'
      return segment.endsWith('?') ? '(?:/[^/]+)?' : '/[^/]+'
    })
    .join('')
  return new RegExp(`^${pattern}$`)
}

/** Quanto è generica una pagina: vince la più precisa, come nel router (`/it/blog/:slug` su `/it/:slug`). */
const vagueness = (path: string) =>
  path
    .split('/')
    .reduce(
      (sum, part) => sum + (/[*+]$|\(\.\*\)/.test(part) ? 100 : hasParameters(part) ? 1 : 0),
      0,
    )

/**
 * Pagine per cui il build non ha creato nessun file. Ogni file vale per una pagina sola: `/it/:slug`
 * corrisponde anche a `/it/contatti`, che però è un'altra pagina.
 */
export function findDynamicPages(paths: readonly string[], prerendered: readonly string[]) {
  const candidates = paths
    .map((path) => ({ path, pattern: routePattern(path), vagueness: vagueness(path) }))
    .sort((a, b) => a.vagueness - b.vagueness)
  const withFile = new Set(
    prerendered.map((route) => candidates.find(({ pattern }) => pattern.test(route))?.path),
  )
  return paths.filter((path) => !withFile.has(path))
}

/** Regole di `run_worker_first`: `*` vale qualsiasi testo, `!` davanti esclude. */
function runsWorkerFirst(rules: AssetRouting['run_worker_first'], path: string): boolean {
  if (!Array.isArray(rules)) return rules === true
  const matches = (rule: string) =>
    new RegExp(`^${rule.split('*').map(escapeRegExp).join('.*')}$`).test(path)
  const excluded = rules.some((rule) => rule.startsWith('!') && matches(rule.slice(1)))
  return !excluded && rules.some((rule) => !rule.startsWith('!') && matches(rule))
}

/**
 * Pagine che nessuno può aprire dal browser: non hanno un file e, con `404-page`, Cloudflare risponde
 * con il 404 statico a chi naviga verso un indirizzo senza file, senza interpellare il Worker.
 */
export function findUnreachablePages(
  dynamicPages: readonly string[],
  environments: Record<string, AssetRouting>,
): string[] {
  return Object.entries(environments).flatMap(([env, routing]) => {
    if ((routing.not_found_handling ?? 'none') === 'none') return []
    return dynamicPages
      .filter((path) => !runsWorkerFirst(routing.run_worker_first, path))
      .map((path) => `${path} (${env || 'locale'})`)
  })
}

interface RedirectRule {
  redirect?: { to: string; statusCode: number }
}

/** Indirizzi che `routeRules` manda altrove. */
export const redirectSources = (rules: Record<string, RedirectRule>) =>
  Object.keys(rules).filter((path) => rules[path]?.redirect)

/** Per `routeRules` `/vecchio/` e `/vecchio` sono lo stesso indirizzo. */
const withoutSlash = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path)

/**
 * Le due forme di un indirizzo che `routeRules` manda altrove: per Cloudflare `/vecchio` e `/vecchio/`
 * sono indirizzi diversi, e una riga vale per uno solo. Con un'estensione (`/vecchio.html`) la forma
 * con la barra finale non la scrive nessuno.
 */
function bothForms(path: string): string[] {
  const bare = withoutSlash(path)
  return bare === '/' || /\.[^/.]+$/.test(bare) ? [bare] : [bare, `${bare}/`]
}

/**
 * Per ogni redirect Nuxt aggiunge una pagina vuota all'elenco delle pagine, e scrive `/vecchio/**` come
 * `/vecchio/:pathMatch(.*)`. Non sono pagine del sito: risponde Cloudflare, con `_redirects`.
 */
export const redirectPages = (rules: Record<string, RedirectRule>) =>
  redirectSources(rules).map((path) => withoutSlash(path.replace(/\/[^/]*\*\*/, '/:pathMatch(.*)')))

/**
 * Riconosce gli indirizzi che un redirect di `routeRules` manda altrove: `/vecchio/**` vale per
 * `/vecchio` e per tutto ciò che contiene. Per questi non si crea nessun file: Cloudflare esegue il
 * redirect prima di cercarlo, e tra i file del sito sembrerebbe una pagina senza contenuto.
 */
export function isRedirected(rules: Record<string, RedirectRule>) {
  const sources = redirectSources(rules)
  const exact = new Set(sources.filter((path) => !path.endsWith('/**')).flatMap(bothForms))
  const sections = sources
    .filter((path) => path.endsWith('/**'))
    .map((path) => path.slice(0, -'/**'.length))
  return (address: string) => {
    const path = address.split(/[?#]/, 1)[0]!
    return (
      exact.has(path) ||
      sections.some((section) => path === section || path.startsWith(`${section}/`))
    )
  }
}

/** Gli stati che Cloudflare accetta: con `200` mostra un'altra pagina del sito allo stesso indirizzo. */
const LINE_STATUSES = ['200', '301', '302', '303', '307', '308']
const REDIRECT_STATUSES = LINE_STATUSES.filter((status) => status !== '200')

/**
 * Controlla un redirect prima che arrivi in `_redirects`, da `routeRules` o da una riga scritta a mano.
 *
 * Una riga è testo separato da spazi: un valore sbagliato ne cambierebbe il senso, e una riga che
 * Cloudflare non capisce viene saltata con un solo avviso. La destinazione poi la deve decidere chi
 * scrive la regola. Se una parte variabile (`**`, `:splat`, `:nome`) fa da dominio, o da prima parte
 * del percorso, il sito di arrivo lo sceglie chi prepara il link: con `/vecchio/* /:splat`
 * l'indirizzo `/vecchio//altro.example` porta a `//altro.example`, che per un browser è un altro sito.
 */
function assertRedirect(
  origin: string,
  from: string,
  to: string | undefined,
  status: string | undefined,
  statuses: string[],
) {
  const fail = (problem: string): never => {
    throw new Error(`${origin}: ${problem}`)
  }
  if (!to) return fail('manca la destinazione')
  if (/\s/.test(from + to)) fail('gli indirizzi non possono contenere spazi (usa %20)')
  if (/\p{Cc}/u.test(from + to)) fail('gli indirizzi contengono caratteri di controllo')
  if (!from.startsWith('/')) fail('l\'indirizzo di partenza deve iniziare con "/"')
  if (status !== undefined && !statuses.includes(status)) {
    fail(`stato ${status} non valido: usa 301 o 302`)
  }
  const target = JSON.stringify(to)
  if (to.includes('\\')) {
    fail(`${target} contiene una barra rovesciata, che i browser leggono come "/"`)
  }
  // Scritti anche come `%2e`. Cloudflare li risolve quando legge la riga, prima di usarla: la parte
  // fissa controllata qui sotto sparirebbe, e la regola varrebbe per un indirizzo diverso da quello scritto
  for (const address of [from, to]) {
    const parts = address.split(/[?#]/, 1)[0]!.split('/')
    if (parts.some((part) => /^(?:\.|%2e){1,2}$/i.test(part))) {
      fail(
        `${JSON.stringify(address)} contiene "." o "..", che Cloudflare risolve: "/it/../:splat" diventa "/:splat". Scrivi l'indirizzo per intero`,
      )
    }
  }
  if (to.startsWith('/')) {
    const first = to.slice(1).split(/[/?#]/, 1)[0]!
    if (to.startsWith('//') || /[:*]/.test(first)) {
      fail(
        `${target} può portare fuori dal sito: dopo la prima "/" serve una parte fissa, per esempio "/it/…". Un altro sito si scrive con "https://"`,
      )
    }
    return
  }
  const host = /^https:\/\/([^/?#]*)/.exec(to)?.[1]
  if (host === undefined) return fail(`${target} deve iniziare con "/" oppure con "https://"`)
  if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) {
    fail(
      `in ${target} il dominio deve essere fisso: scrivilo per intero e chiudilo con "/" prima di ogni parte variabile`,
    )
  }
}

/** Le righe di `public/_redirects`, senza i commenti, controllate come i redirect di `routeRules`. */
function assertOwnLines(lines: string[]) {
  for (const line of lines.filter((line) => !line.startsWith('#'))) {
    const origin = `_redirects, riga ${JSON.stringify(line)}`
    const [from, to, status, ...rest] = line.split(/\s+/)
    if (rest.length > 0) {
      throw new Error(`${origin}: troppe parti, bastano indirizzo, destinazione e stato`)
    }
    assertRedirect(origin, from!, to, status, LINE_STATUSES)
  }
}

/**
 * Porta in `_redirects` i redirect di `routeRules`, compreso quello di `/sitemap.xml` aggiunto dal
 * modulo della sitemap. Da soli li eseguirebbe il Worker: una richiesta contata a ogni visita, e con
 * `404-page` chi naviga riceverebbe il 404 statico. Nitro lo fa solo per Cloudflare Pages.
 *
 * Le righe scritte a mano in `public/_redirects` restano e hanno la precedenza. Cloudflare le esegue
 * così come sono: passano dagli stessi controlli.
 */
export function mergeRedirects(current: string, rules: Record<string, RedirectRule>): string {
  const own = current
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  assertOwnLines(own)
  const declared = new Set(own.map((line) => line.split(/\s+/)[0]))
  // Doppioni interni di Nuxt, uno per ogni redirect
  const sources = redirectSources(rules).filter((path) => !path.endsWith('/_payload.json'))
  const isSection = (path: string) => path.endsWith('/**')
  // Una regola scritta per un indirizzo solo vince su una sezione che lo comprende
  const exact = new Set(sources.filter((path) => !isSection(path)).flatMap(bothForms))
  // Una riga per indirizzo di partenza, nell'ordine in cui sono scritte le regole
  const lines = new Map<string, string>()
  for (const path of sources) {
    const { to, statusCode } = rules[path]!.redirect!
    const origin = `Redirect da ${JSON.stringify(path)}`
    assertRedirect(origin, path, to, String(statusCode), REDIRECT_STATUSES)
    if (!isSection(path)) {
      for (const from of bothForms(path)) lines.set(from, `${from} ${to} ${statusCode}`)
      continue
    }
    const section = path.slice(0, -'/**'.length)
    // Per Nitro `/vecchio/**` comprende `/vecchio`, per Cloudflare no
    for (const from of section ? bothForms(section) : []) {
      if (!exact.has(from)) lines.set(from, `${from} ${to.replace(/\/\*\*$/, '')} ${statusCode}`)
    }
    lines.set(`${section}/*`, `${section}/* ${to.replace(/\/\*\*$/, '/:splat')} ${statusCode}`)
  }
  const added = [...lines]
    .map(([from, line]) => ({ from, line }))
    .filter(({ from }) => !declared.has(from))
  // Cloudflare vuole prima le regole senza parti variabili
  const isVariable = (line: string) => /^\s*\S*(?:\*|\/:)/.test(line)
  // Tra quelle con una parte variabile Cloudflare usa la prima che corrisponde, routeRules la più
  // precisa, cioè la più lunga: `/blog/2020/**` va scritta prima di `/blog/**`
  const precise = added
    .filter(({ line }) => isVariable(line))
    .sort((a, b) => b.from.length - a.from.length)
  const sorted = [
    ...own.filter((line) => !isVariable(line)),
    ...added.filter(({ line }) => !isVariable(line)).map(({ line }) => line),
    ...own.filter((line) => isVariable(line)),
    ...precise.map(({ line }) => line),
  ]
  return sorted.length > 0 ? `${sorted.join('\n')}\n` : ''
}
