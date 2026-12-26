import type { z } from 'zod'
import { BASE_WORKER_NAME } from '../../scripts/lib/template-values.ts'
import { categoriesNeedingConsent } from '../../shared/site/cookies.ts'
import { companySchema } from '../../shared/site/company-schema.ts'
import { cookiesSchema } from '../../shared/site/cookies-schema.ts'
import { limitsSchema } from '../../shared/site/limits-schema.ts'
import { logEventsSchema } from '../../shared/site/log-events-schema.ts'
import { LOCALES } from '../../shared/site/locales.ts'
import { missingAlt } from '../../shared/site/media.ts'
import { mediaManifestSchema } from '../../shared/site/media-schema.ts'
import { siteSchema, type Site } from '../../shared/site/site-schema.ts'
import { templatesSchema, type Templates } from '../../shared/site/template-schema.ts'
import type { SiteConfig } from './load.ts'
import { isSharedDomain } from './shared-domains.ts'

type Csp = Readonly<Record<string, readonly string[]>>

/** Direttive che decidono quale codice può girare; `default-src` vale per quelle non scritte */
const CODE_DIRECTIVES = [
  'default-src',
  'script-src',
  'script-src-elem',
  'script-src-attr',
  'worker-src',
  'child-src',
  'object-src',
  'base-uri',
]
/**
 * Un'origine https:// con il dominio per intero. Niente `https://*.dominio`: in una rete condivisa
 * comprende anche i file caricati da altri (`*.googleapis.com` contiene `storage.googleapis.com`), e
 * uno script inserito nella pagina potrebbe prenderli da lì. Basta per i servizi di statistiche e per le
 * mappe compatibili con questa CSP, perché i loro script stanno su pochi domini fissi; gli indirizzi
 * che variano (es. `region1.google-analytics.com`) servono a connect-src e img-src, dove `*.` resta.
 */
const FULL_ORIGIN = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])$/

/**
 * Fonti che annullano la protezione della CSP. Dove si esegue codice si elenca ciò che è ammesso, non
 * ciò che è vietato: `*`, `https:`, `blob:`, `'strict-dynamic'`, `'unsafe-hashes'` e ogni parola chiave
 * futura restano fuori da soli. Gli hash degli script inline li calcola la base, mai a mano.
 * Altrove `'unsafe-inline'` è ammesso solo per gli attributi `style`, che Vue scrive nell'HTML.
 */
function isUnsafeCspSource(directive: string, source: string): boolean {
  if (CODE_DIRECTIVES.includes(directive)) {
    if (source === "'wasm-unsafe-eval'") return directive !== 'script-src'
    return source !== "'self'" && source !== "'none'" && !FULL_ORIGIN.test(source)
  }
  // Il browser accetta anche `'Unsafe-Inline'`
  const keyword = source.toLowerCase()
  if (keyword === "'unsafe-inline'") return directive !== 'style-src-attr'
  // Uno spazio o un `;` aggiungerebbero altre fonti, o un'altra direttiva, senza passare di qui
  return keyword === "'unsafe-eval'" || !/^[^\s;,]+$/.test(source)
}

/**
 * Direttive dove un dominio condiviso vale come un jolly. `default-src` e `child-src` contano solo quando
 * il browser le usa al posto di quelle degli script e dei worker: altrimenti riguardano il resto, es. i
 * font. Un `script-src` aggiunto da un servizio non cambia nulla: partirebbe dai valori di `default-src`
 * (`resolveCspDirectives`).
 */
function runsCode(directive: string, csp: Csp): boolean {
  if (directive === 'default-src') return !csp['script-src']
  if (directive === 'child-src') return !csp['worker-src']
  return ['script-src', 'script-src-elem', 'script-src-attr', 'worker-src'].includes(directive)
}

/** Perché una fonte non va bene e cosa scrivere al suo posto, oppure `null` se è ammessa. */
function sourceProblem(directive: string, source: string, csp: Csp): string | null {
  if (isUnsafeCspSource(directive, source)) {
    if (!CODE_DIRECTIVES.includes(directive)) return 'non è ammesso'
    return source.includes('*')
      ? 'non è ammesso: qui serve ogni dominio per intero, es. https://cdn.esempio.it'
      : "non è ammesso: qui valgono solo 'self', 'none' e domini https:// per intero (docs/COOKIE.md)"
  }
  if (runsCode(directive, csp) && isSharedDomain(source)) {
    return (
      'non è ammesso: lì chiunque può pubblicare un file, quindi vale come un jolly. ' +
      "Porta lo script nel sito e servilo da 'self' (docs/COOKIE.md)"
    )
  }
  return null
}

/** Fonti non ammesse in un gruppo di direttive; `where` dice dove sono scritte. */
function cspSourceProblems(where: string, csp: Csp): string[] {
  return Object.entries(csp).flatMap(([directive, sources]) => {
    // Il browser accetta anche `Script-Src`, che qui sfuggirebbe al confronto
    if (!/^[a-z-]+$/.test(directive)) {
      return [
        `${where} → ${directive}: il nome di una direttiva ha solo lettere minuscole e trattini`,
      ]
    }
    return sources.flatMap((source) => {
      const problem = sourceProblem(directive, source, csp)
      return problem ? [`${where} → ${directive}: ${source} ${problem}`] : []
    })
  })
}

/** Senza queste direttive, e senza `default-src` che le sostituisce, il browser ammette tutto. */
function missingCspDirectives(csp: Csp): string[] {
  const fallback = Boolean(csp['default-src'])
  return [
    ...(fallback ? [] : ['script-src', 'object-src'].filter((name) => !csp[name])),
    // Non eredita da default-src
    ...(csp['base-uri'] ? [] : ['base-uri']),
  ]
}

/** Come la legge il browser: nomi in minuscolo, spazi e `;` in più ignorati */
function parseCsp(value: string): Csp {
  const csp: Record<string, string[]> = {}
  for (const directive of value.split(';')) {
    const [name = '', ...sources] = directive.trim().split(/\s+/)
    // Di una direttiva ripetuta il browser usa solo la prima: qui si guardano tutte
    if (name) (csp[name.toLowerCase()] ??= []).push(...sources)
  }
  return csp
}

/** Nessuno script può partire: allora `base-uri` e le altre direttive mancanti non aprono nulla */
function blocksScripts(csp: Csp): boolean {
  const { sandbox } = csp
  if (sandbox && !sandbox.some((flag) => flag.toLowerCase() === 'allow-scripts')) return true
  const fallback = csp['script-src'] ?? csp['default-src']
  return ['script-src', 'script-src-elem', 'script-src-attr'].every((name) => {
    const sources = csp[name] ?? fallback
    return sources?.every((source) => source === "'none'") ?? false
  })
}

/** Più di così nasconderebbe il resto del messaggio */
const MAX_LISTED_PAGES = 3

/**
 * Pagine di Nuxt a cui una regola di `routeRules` arriva di sicuro. Nitro legge le regole così:
 * `/a/**` vale per `/a` e per tutto ciò che sta sotto, ogni altra alla lettera. Di una pagina con
 * parametri (`/it/prodotti/:id()`) conta la parte fissa, `/it/prodotti`: se la regola comprende già
 * quella, comprende ogni suo indirizzo. Dove non è certo (una regola con parametri, o scritta per un solo
 * indirizzo di una pagina che ne ha molti) non si segnala nulla: lì potrebbe rispondere un gestore.
 */
function pagesCoveredBy(route: string, pagePaths: readonly string[]): string[] {
  const coversBelow = route.endsWith('/**')
  const base = (coversBelow ? route.slice(0, -3) : route).replace(/(?<=.)\/$/, '')
  if (/[:*]/.test(base)) return []
  return pagePaths.filter((path) => {
    const segments = path.split('/')
    const firstParameter = segments.findIndex((segment) => /[:*(]/.test(segment))
    const fixed = (firstParameter < 0 ? segments : segments.slice(0, firstParameter)).join('/')
    if (coversBelow) return `${fixed}/`.startsWith(`${base}/`)
    return firstParameter < 0 && (fixed || '/') === base
  })
}

/**
 * CSP dichiarate per una singola route in `routeRules`, da nuxt.config.ts o da un modulo. Sostituiscono
 * quella del sito per intero, quindi valgono le stesse regole. Quelle impostate dal codice
 * (`setResponseHeader`) esistono solo mentre il sito gira: qui non si possono vedere.
 *
 * Su una pagina di Nuxt non funzionano, in nessuno dei due modi di servirla: resa dal Worker riceve
 * comunque la CSP del sito (server/plugins/security-headers.ts); prerenderizzata riceve quella della
 * route, che in `_headers` prende il posto di quella del sito e non ha gli hash dei suoi script. Il
 * browser li blocca e la pagina resta ferma, senza che il build dica nulla.
 */
export function findRouteCspProblems(
  routeRules: Readonly<Record<string, { headers?: Readonly<Record<string, string>> }>>,
  pages: readonly RoutePage[] = [],
): string[] {
  // Un genitore e il figlio senza percorso hanno lo stesso indirizzo
  const pagePaths = [...new Set(fullPaths(pages))]
  return Object.entries(routeRules).flatMap(([route, { headers = {} }]) =>
    Object.entries(headers)
      .filter(([name]) => name.toLowerCase() === 'content-security-policy')
      .flatMap(([, value]) => {
        const csp = parseCsp(value)
        const where = `routeRules "${route}" → Content-Security-Policy`
        const missing = blocksScripts(csp) ? [] : missingCspDirectives(csp)
        const covered = pagesCoveredBy(route, pagePaths)
        const others = covered.length - MAX_LISTED_PAGES
        return [
          ...(covered.length > 0
            ? [
                `${where}: questa regola arriva a una pagina di Nuxt (` +
                  covered.slice(0, MAX_LISTED_PAGES).join(', ') +
                  (others > 0 ? ` e ${others === 1 ? 'un’altra' : `altre ${others}`}` : '') +
                  '), dove non funziona: resa dal Worker la pagina riceve comunque la CSP del sito, ' +
                  'prerenderizzata riceve questa senza gli hash dei suoi script, che il browser ' +
                  'blocca. Per le pagine cambia site/security.ts; restringi la regola a ciò che non ' +
                  'è una pagina (docs/BASE-COMUNE.md, "La CSP di una singola route")',
              ]
            : []),
          ...cspSourceProblems(where, csp),
          ...missing.map(
            (name) =>
              `${where} → ${name}: manca, e senza è ammesso tutto (la CSP di una route sostituisce ` +
              'per intero quella del sito)',
          ),
        ]
      }),
  )
}

function schemaProblems(file: string, schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value)
  if (result.success) return []
  return result.error.issues.map(
    (issue) => `site/${file} → ${issue.path.join('.') || '(file)'}: ${issue.message}`,
  )
}

/** `site/template.ts` si legge a parte: `loadTemplates` in load.ts */
export const findTemplateProblems = (templates: unknown): string[] =>
  schemaProblems('template.ts', templatesSchema, templates)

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
  problems.push(
    ...cspSourceProblems('site/security.ts', config.security.csp),
    ...missingCspDirectives(config.security.csp).map(
      (name) => `site/security.ts → ${name}: manca, e senza è ammesso tutto`,
    ),
    ...config.site.thirdPartyServices.flatMap(({ id, csp }) =>
      // Assente solo se il file non rispetta il tipo: lo segnala già lo schema qui sopra
      cspSourceProblems(`site/site.ts → servizio "${id}"`, csp ?? {}),
    ),
  )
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

/**
 * Ciò che in un indirizzo va codificato: lettere accentate, spazi e ogni altro carattere fuori
 * dall'ASCII. Più `%`, perché Nuxt il percorso di un file `caffè.vue` lo passa già codificato.
 */
const NEEDS_ENCODING = /[^\x21-\x7e]|%/

/** Com'era scritto, per dirlo a chi legge: `/it/caff%C3%A8` → `/it/caffè` */
function readablePath(path: string): string {
  try {
    return decodeURI(path)
  } catch {
    return path
  }
}

/**
 * Pagine con un indirizzo da codificare, nella forma in cui sono scritte. @nuxtjs/sitemap le elenca
 * codificate due volte (`/it/caff%25C3%25A8`), cioè con un indirizzo che risponde 404, e la stessa
 * lettera si può scrivere in più modi (`è`, oppure `e` più l'accento): si usano solo lettere senza
 * accento, cifre e trattini.
 */
export function findEncodedPagePaths(pages: readonly RoutePage[]): string[] {
  const paths = fullPaths(pages).filter((path) => NEEDS_ENCODING.test(path))
  return [...new Set(paths.map(readablePath))]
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
  templates: Templates = [],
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
  } else {
    // Con quel nome wrangler.jsonc sembra quello della base o del template, e nessun suo valore è sbagliato
    const { workerName } = config.site
    if (
      [BASE_WORKER_NAME, ...templates.map((template) => template.workerName)].includes(workerName)
    ) {
      blockers.push(
        `site/site.ts → workerName: è ancora "${workerName}", quello da cui è nato il progetto. ` +
          'Il deploy sostituirebbe quel Worker: scegline uno suo (docs/DEPLOY.md, passo 2)',
      )
    }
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
