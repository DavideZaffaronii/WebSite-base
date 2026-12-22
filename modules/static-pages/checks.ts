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

/**
 * Per ogni redirect Nuxt aggiunge una pagina vuota all'elenco delle pagine, e scrive `/vecchio/**` come
 * `/vecchio/:pathMatch(.*)`. Non sono pagine del sito: risponde Cloudflare, con `_redirects`.
 */
export const redirectPages = (rules: Record<string, RedirectRule>) =>
  redirectSources(rules).map((path) => path.replace(/\/[^/]*\*\*/, '/:pathMatch(.*)'))

/**
 * Riconosce gli indirizzi che un redirect di `routeRules` manda altrove: `/vecchio/**` vale per
 * `/vecchio` e per tutto ciò che contiene. Per questi non si crea nessun file: Cloudflare esegue il
 * redirect prima di cercarlo, e tra i file del sito sembrerebbe una pagina senza contenuto.
 */
export function isRedirected(rules: Record<string, RedirectRule>) {
  const sources = redirectSources(rules)
  const exact = new Set(sources.filter((path) => !path.endsWith('/**')))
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

/** Una riga di `_redirects` è testo separato da spazi: un valore sbagliato ne cambierebbe il senso. */
function assertRedirect(from: string, { to, statusCode }: NonNullable<RedirectRule['redirect']>) {
  const fail = (problem: string) => {
    throw new Error(`Redirect da ${JSON.stringify(from)}: ${problem}`)
  }
  if (!to) fail('manca la destinazione')
  if (/\s/.test(from + to)) fail('gli indirizzi non possono contenere spazi (usa %20)')
  if (![301, 302, 303, 307, 308].includes(statusCode)) {
    fail(`stato ${statusCode} non valido: usa 301 o 302`)
  }
  // `/vecchio//altro.example` diventerebbe `//altro.example`
  if (to === '/**') fail('verso "/**" si potrebbe finire fuori dal sito: usa per esempio "/it/**"')
}

/**
 * Porta in `_redirects` i redirect di `routeRules`, compreso quello di `/sitemap.xml` aggiunto dal
 * modulo della sitemap. Da soli li eseguirebbe il Worker: una richiesta contata a ogni visita, e con
 * `404-page` chi naviga riceverebbe il 404 statico. Nitro lo fa solo per Cloudflare Pages.
 *
 * Le righe scritte a mano in `public/_redirects` restano e hanno la precedenza.
 */
export function mergeRedirects(current: string, rules: Record<string, RedirectRule>): string {
  const own = current.split('\n').filter((line) => line.trim())
  const declared = new Set(own.map((line) => line.trim().split(/\s+/)[0]))
  const added = redirectSources(rules)
    // Doppioni interni di Nuxt, uno per ogni redirect
    .filter((path) => !path.endsWith('/_payload.json'))
    .flatMap((path) => {
      const redirect = rules[path]!.redirect!
      assertRedirect(path, redirect)
      const { to, statusCode } = redirect
      const row = (from: string, target: string) => ({
        from,
        line: `${from} ${target} ${statusCode}`,
      })
      if (!path.endsWith('/**')) return [row(path, to)]
      const section = path.slice(0, -'/**'.length)
      const rows = [row(`${section}/*`, to.replace(/\/\*\*$/, '/:splat'))]
      // Per Nitro `/vecchio/**` comprende `/vecchio`, per Cloudflare no
      return section && !rules[section]?.redirect
        ? [row(section, to.replace(/\/\*\*$/, '')), ...rows]
        : rows
    })
    .filter(({ from }) => !declared.has(from))
    .map(({ line }) => line)
  // Cloudflare vuole prima le regole senza parti variabili
  const isVariable = (line: string) => /^\s*\S*(?:\*|\/:)/.test(line)
  const lines = [...own, ...added]
  const sorted = [
    ...lines.filter((line) => !isVariable(line)),
    ...lines.filter((line) => isVariable(line)),
  ]
  return sorted.length > 0 ? `${sorted.join('\n')}\n` : ''
}
