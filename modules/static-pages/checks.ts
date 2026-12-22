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

/** Pagine per cui il build non ha creato nessun file. */
export function findDynamicPages(paths: readonly string[], prerendered: readonly string[]) {
  const fixed = fixedPaths(paths)
  // `/it/:slug` corrisponde anche a `/it/contatti`, che però è il file di un'altra pagina
  const others = prerendered.filter((route) => !fixed.includes(route))
  return paths.filter((path) => {
    const files = hasParameters(path) ? others : prerendered
    return !files.some((route) => routePattern(path).test(route))
  })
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

/** Indirizzi che `routeRules` manda altrove: non sono pagine, anche se Nuxt li elenca tra le pagine. */
export const redirectSources = (rules: Record<string, RedirectRule>) =>
  Object.keys(rules).filter((path) => rules[path]?.redirect)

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
    .map((path) => {
      const { to, statusCode } = rules[path]!.redirect!
      const from = path.replace(/\/\*\*$/, '/*')
      return { from, line: `${from} ${to.replace(/\/\*\*$/, '/:splat')} ${statusCode}` }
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
