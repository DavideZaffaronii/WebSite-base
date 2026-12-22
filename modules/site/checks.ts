import type { z } from 'zod'
import { categoriesNeedingConsent } from '../../shared/site/cookies.ts'
import { companySchema } from '../../shared/site/company-schema.ts'
import { cookiesSchema } from '../../shared/site/cookies-schema.ts'
import { limitsSchema } from '../../shared/site/limits-schema.ts'
import { logEventsSchema } from '../../shared/site/log-events-schema.ts'
import { LOCALES } from '../../shared/site/locales.ts'
import { missingAlt } from '../../shared/site/media.ts'
import { mediaManifestSchema } from '../../shared/site/media-schema.ts'
import { siteSchema, type Site } from '../../shared/site/site-schema.ts'
import type { SiteConfig } from './load.ts'

/** Direttive che decidono quale codice può girare; `default-src` vale per quelle non scritte */
const CODE_DIRECTIVES = [
  'default-src',
  'script-src',
  'script-src-elem',
  'script-src-attr',
  'worker-src',
  'child-src',
]
/** Indirizzi che contengono il codice stesso: ammetterli equivale ad ammettere codice inline */
const INLINE_CODE_SCHEMES = ['blob:', 'data:']

/**
 * Fonti che annullano la protezione della CSP. `'unsafe-inline'` è ammesso solo per gli attributi
 * `style`, che Vue scrive nell'HTML: mai per i tag `<style>` né per gli script.
 */
function isUnsafeCspSource(directive: string, source: string): boolean {
  if (source === "'unsafe-eval'") return true
  if (source === "'unsafe-inline'") return directive !== 'style-src-attr'
  return CODE_DIRECTIVES.includes(directive) && INLINE_CODE_SCHEMES.includes(source)
}

function schemaProblems(file: string, schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value)
  if (result.success) return []
  return result.error.issues.map(
    (issue) => `site/${file} → ${issue.path.join('.') || '(file)'}: ${issue.message}`,
  )
}

/** Errori nei dati di `site/`: bloccano sempre, anche in sviluppo. */
export function findConfigProblems(config: SiteConfig): string[] {
  const problems = [
    ...schemaProblems('company.ts', companySchema, config.company),
    ...schemaProblems('site.ts', siteSchema, config.site),
    ...schemaProblems('cookies.ts', cookiesSchema, config.cookies),
    ...schemaProblems('limits.ts', limitsSchema, config.limits),
    ...schemaProblems('log-events.ts', logEventsSchema, config.logEvents),
    ...schemaProblems('media.json', mediaManifestSchema, config.media),
  ]
  for (const [directive, sources] of Object.entries(config.security.csp)) {
    for (const source of sources) {
      if (isUnsafeCspSource(directive, source)) {
        problems.push(`site/security.ts → ${directive}: ${source} non è ammesso`)
      }
    }
  }
  // Il banner propone solo le categorie presenti nel registro: il servizio non partirebbe mai
  const offered = categoriesNeedingConsent(config.cookies)
  for (const { id, category } of config.site.thirdPartyServices) {
    if (category !== 'necessary' && !offered.includes(category)) {
      problems.push(
        `site/cookies.ts: il servizio "${id}" è nella categoria "${category}", ma nessun cookie ` +
          'del registro lo è. Aggiungi i cookie del servizio (docs/COOKIE.md)',
      )
    }
  }
  return problems
}

export interface RoutePage {
  path: string
  children?: RoutePage[]
}

function fullPaths(pages: readonly RoutePage[], parent = ''): string[] {
  return pages.flatMap((page) => {
    const path = page.path.startsWith('/') ? page.path : `${parent}/${page.path}`
    const own = path.length > 1 ? path.replace(/\/$/, '') : path
    return [own, ...fullPaths(page.children ?? [], own)]
  })
}

/**
 * Una pagina dinamica (`/it/:slug()`) copre il percorso; una "cattura tutto" no, perché
 * risponderebbe anche per pagine che non esistono.
 */
function routeMatches(route: string, path: string): boolean {
  const pattern = route
    .split('/')
    .map((segment) => {
      if (!segment.includes(':')) return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return /\(\.\*\)|[*+]$/.test(segment) ? '(?!)' : '[^/]+'
    })
    .join('/')
  return new RegExp(`^${pattern}$`).test(path)
}

/** Pagine legali dichiarate in `site/site.ts` ma non ancora create. */
export function findMissingLegalPages(site: Site, pages: readonly RoutePage[]): string[] {
  const routes = fullPaths(pages)
  return Object.entries(site.legalPages).flatMap(([name, paths]) =>
    LOCALES.filter((locale) => site.locales.includes(locale))
      .map((locale) => paths[locale])
      .filter((path) => !routes.some((route) => routeMatches(route, path)))
      .map((path) => `${path} (${name})`),
  )
}

/** Mancanze ammesse nel template, che però impediscono di pubblicare un sito vero. */
export function findPublishBlockers(
  config: SiteConfig,
  missingLegalPages: string[],
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const blockers: string[] = []
  if (env.SITE_DIR) {
    blockers.push(
      `SITE_DIR=${env.SITE_DIR}: una configurazione diversa da site/ serve solo ai test`,
    )
  }
  if (config.company.isExample) {
    blockers.push(
      'site/company.ts contiene ancora i dati di esempio: compilalo e imposta isExample: false',
    )
  }
  if (missingLegalPages.length > 0) {
    blockers.push(
      `mancano le pagine legali dichiarate in site/site.ts: ${missingLegalPages.join(', ')}. ` +
        'Creale partendo da docs/legal-templates/',
    )
  }
  if (env.MEDIA_LOCAL === 'true') {
    blockers.push('MEDIA_LOCAL=true: le immagini verrebbero cercate sul Worker, dove non ci sono')
  }
  if (!config.site.mediaDomain) {
    blockers.push(
      'site/site.ts → mediaDomain: serve il dominio delle immagini su R2 (docs/IMMAGINI.md)',
    )
  }
  return blockers
}

export function findWarnings(config: SiteConfig): string[] {
  const names = missingAlt(config.media)
  return names.length > 0
    ? [`site/media.json: testo alternativo (alt) IT/EN mancante per: ${names.join(', ')}`]
    : []
}
