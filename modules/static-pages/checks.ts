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
    fail(`stato ${status} non valido: usa uno tra ${statuses.join(', ')}`)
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

/** Come Cloudflare riconosce una parte variabile nell'indirizzo di partenza. */
const VARIABLE = /\*|:[A-Za-z]\w*/
const isVariable = (from: string) => VARIABLE.test(from)

/** I limiti di Cloudflare: ciò che li supera viene saltato, con un solo avviso. */
const LIMITS = { lineLength: 2000, fixedLines: 2000, variableLines: 100 }

/**
 * Una riga che Cloudflare accetta ma legge in un altro modo, o che scarta: a volte senza nemmeno un
 * avviso. Il redirect non esisterebbe, o varrebbe per indirizzi diversi da quelli scritti. Ogni caso è
 * stato provato con Wrangler.
 */
function assertLine(origin: string, from: string, to: string, status: string | undefined) {
  const fail = (problem: string): never => {
    throw new Error(`${origin}: ${problem}`)
  }
  const [source, target] = [JSON.stringify(from), JSON.stringify(to)]
  if (/[?#]/.test(from)) {
    fail(
      `${source} contiene "?" o "#", ma Cloudflare guarda solo il percorso: la regola varrebbe con qualsiasi parametro. Togli quella parte`,
    )
  }
  // `*` si chiama `splat`
  const names = [...from.matchAll(new RegExp(VARIABLE, 'g'))].map(([part]) =>
    part === '*' ? 'splat' : part.slice(1),
  )
  if (new Set(names).size < names.length) {
    fail(
      `${source} usa due volte la stessa parte variabile: Cloudflare scarta la regola senza avvisare`,
    )
  }
  if (to.includes('*')) {
    fail(
      `in ${target} "*" non è una parte variabile: in routeRules si scrive "/**" alla fine, in public/_redirects ":splat"`,
    )
  }
  const unknown = [...to.replace(/^https:/, '').matchAll(/:([A-Za-z]\w*)/g)]
    .map(([, name]) => name!)
    .find((name) => !names.includes(name))
  if (unknown) {
    fail(
      `${target} usa ":${unknown}", che l'indirizzo di partenza non definisce: resterebbe scritto così nell'indirizzo di arrivo`,
    )
  }
  if (!to.startsWith('/')) {
    if (status === '200') fail('con lo stato 200 la destinazione deve essere una pagina del sito')
    return
  }
  if (/\/index(?:\.html)?$/.test(to.split(/[?#]/, 1)[0]!)) {
    fail(
      `${target} finisce con "/index" o "/index.html": Cloudflare lo riporta all'indirizzo senza, e in alcuni casi scarta la regola. Scrivi l'indirizzo della pagina, per esempio "/it"`,
    )
  }
  // Cloudflare esegue i redirect prima di cercare il file. Con lo stato 200 mostra la pagina e basta
  if (status === '200') return
  const pattern = from
    .split(new RegExp(`(${VARIABLE.source})`))
    .map((part, index) => (index % 2 === 0 ? escapeRegExp(part) : part === '*' ? '.*' : '[^/]+'))
    .join('')
  const reached = to.split(/[?#]/, 1)[0]!.replace(/:[A-Za-z]\w*/g, 'x')
  if (new RegExp(`^${pattern}$`).test(reached)) {
    fail(
      `${target} è un indirizzo che la stessa regola manda altrove: il browser girerebbe in tondo`,
    )
  }
}

/**
 * Le forme che `routeRules` e Cloudflare leggono in due modi: il redirect farebbe una cosa in `yarn dev`
 * e un'altra sul sito pubblicato. Provate con il router di Nitro e con Wrangler.
 */
function assertRouteRule(origin: string, path: string, to: string) {
  const fail = (problem: string): never => {
    throw new Error(`${origin}: ${problem}`)
  }
  const isSection = path.endsWith('/**')
  const fixed = isSection ? path.slice(0, -'/**'.length) : path
  // Per routeRules `*` è una parte sola dell'indirizzo, per Cloudflare tutto ciò che segue
  if (fixed.includes('*')) {
    fail(
      'in routeRules "*" vale solo alla fine dell\'indirizzo, scritto "/**". Le altre forme si scrivono in public/_redirects',
    )
  }
  // routeRules non applicherebbe mai la regola, Cloudflare leggerebbe `:nome` come parte variabile
  if (/[^/]:/.test(fixed)) {
    fail('routeRules non riconosce ":" in mezzo a una parte dell\'indirizzo')
  }
  if (!isSection && to.endsWith('/**')) {
    fail('"/**" nella destinazione vale solo se anche l\'indirizzo di partenza finisce con "/**"')
  }
  const name = /:[A-Za-z]\w*/.exec(to.replace(/^https:/, ''))?.[0]
  if (name) {
    fail(
      `routeRules non sostituisce "${name}" nella destinazione: usa "/**", o scrivi la riga in public/_redirects`,
    )
  }
}

/** Le righe di `public/_redirects`, senza i commenti, controllate come i redirect di `routeRules`. */
function assertOwnLines(lines: string[]) {
  const seen = new Set<string>()
  for (const line of lines.filter((line) => !line.startsWith('#'))) {
    const origin = `_redirects, riga ${JSON.stringify(line)}`
    const [from, to, status, ...rest] = line.split(/\s+/)
    if (rest.length > 0) {
      throw new Error(`${origin}: troppe parti, bastano indirizzo, destinazione e stato`)
    }
    assertRedirect(origin, from!, to, status, LINE_STATUSES)
    assertLine(origin, from!, to!, status)
    if (seen.has(from!)) {
      throw new Error(
        `${origin}: ${JSON.stringify(from)} è già in un'altra riga, e Cloudflare usa solo la prima`,
      )
    }
    seen.add(from!)
  }
}

/** Ferma il build se Cloudflare salterebbe una parte del file. */
function assertLimits(lines: string[]) {
  const rules = lines.filter((line) => !line.startsWith('#'))
  const long = rules.find((line) => line.length > LIMITS.lineLength)
  if (long) {
    throw new Error(
      `_redirects, riga "${long.slice(0, 80)}…": supera i ${LIMITS.lineLength} caratteri, e Cloudflare la salterebbe`,
    )
  }
  const variable = rules.filter((line) => isVariable(line.split(/\s+/, 1)[0]!)).length
  const fixed = rules.length - variable
  if (fixed > LIMITS.fixedLines) {
    throw new Error(
      `_redirects ha ${fixed} righe per un indirizzo solo: Cloudflare ne legge ${LIMITS.fixedLines} e salta le altre. Un redirect di routeRules ne occupa due, con e senza la barra finale`,
    )
  }
  if (variable > LIMITS.variableLines) {
    throw new Error(
      `_redirects ha ${variable} righe con una parte variabile ("*" o ":nome"): Cloudflare ne legge ${LIMITS.variableLines} e salta le altre`,
    )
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
    assertRouteRule(origin, path, to)
    const add = (from: string, target: string) => {
      assertLine(origin, from, target, String(statusCode))
      lines.set(from, `${from} ${target} ${statusCode}`)
    }
    if (!isSection(path)) {
      for (const from of bothForms(path)) add(from, to)
      continue
    }
    const section = path.slice(0, -'/**'.length)
    // Per Nitro `/vecchio/**` comprende `/vecchio`, per Cloudflare no
    for (const from of section ? bothForms(section) : []) {
      if (!exact.has(from)) add(from, to.replace(/\/\*\*$/, ''))
    }
    add(`${section}/*`, to.replace(/\/\*\*$/, '/:splat'))
  }
  const added = [...lines]
    .map(([from, line]) => ({ from, line }))
    .filter(({ from }) => !declared.has(from))
  const ownIsVariable = (line: string) => isVariable(line.split(/\s+/, 1)[0]!)
  // Tra le righe con una parte variabile Cloudflare usa la prima che corrisponde, routeRules la più
  // precisa, cioè la più lunga: `/blog/2020/**` va scritta prima di `/blog/**`
  const precise = added
    .filter(({ from }) => isVariable(from))
    .sort((a, b) => b.from.length - a.from.length)
  // Cloudflare vuole prima le regole senza parti variabili
  const sorted = [
    ...own.filter((line) => !ownIsVariable(line)),
    ...added.filter(({ from }) => !isVariable(from)).map(({ line }) => line),
    ...own.filter((line) => ownIsVariable(line)),
    ...precise.map(({ line }) => line),
  ]
  assertLimits(sorted)
  return sorted.length > 0 ? `${sorted.join('\n')}\n` : ''
}
