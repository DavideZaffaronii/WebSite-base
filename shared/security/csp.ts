import type { ThirdPartyService } from '../site/site-schema.ts'

export type CspDirectives = Record<string, readonly string[]>

export interface SecurityConfig {
  csp: CspDirectives
  headers: Record<string, string>
}

export const defineSecurity = (config: SecurityConfig): SecurityConfig => config

interface CspContext {
  services: readonly ThirdPartyService[]
  /** Origine delle immagini su R2 (es. https://media.azienda.it); null se servite dal sito */
  mediaOrigin: string | null
}

/** Aggiunge alle direttive del progetto i domini dei servizi attivi e quello delle immagini. */
export function resolveCspDirectives(base: CspDirectives, context: CspContext): CspDirectives {
  const directives: Record<string, string[]> = Object.fromEntries(
    Object.entries(base).map(([name, values]) => [name, [...values]]),
  )
  const extend = (name: string, values: readonly string[]) => {
    // Una direttiva assente eredita da default-src: si parte da quei valori per non allargarla
    const current = (directives[name] ??= [...(directives['default-src'] ?? ["'self'"])])
    for (const value of values) if (!current.includes(value)) current.push(value)
  }
  if (context.mediaOrigin) extend('img-src', [context.mediaOrigin])
  for (const service of context.services) {
    for (const [name, values] of Object.entries(service.csp)) extend(name, values)
  }
  return directives
}

export function serializeCsp(
  directives: CspDirectives,
  scriptHashes: readonly string[] = [],
): string {
  return Object.entries(directives)
    .map(([name, values]) =>
      [name, ...values, ...(name === 'script-src' ? scriptHashes : [])].join(' '),
    )
    .join('; ')
}

/**
 * Un tag, con gli attributi tra virgolette letti per intero: un `<script>` scritto dentro un attributo
 * (es. nella descrizione di una pagina) è testo, non uno script. Lo stesso vale per i commenti.
 */
const ATTRIBUTES = `(?:"[^"]*"|'[^']*'|[^'">])*`
/**
 * Elementi il cui contenuto per il browser è solo testo: uno `<script>` scritto lì non parte, e il suo
 * hash autorizzerebbe lo stesso testo messo altrove nella pagina. Es. un valore scelto da un utente e
 * scritto in uno stile con `useHead()`, che di quel testo protegge solo la chiusura `</style`.
 */
const TEXT_ELEMENTS = 'style|noscript|title|textarea|iframe|xmp|noembed|noframes'
const SCRIPT_OR_TAG = new RegExp(
  [
    // Senza chiusura arrivano alla fine, come nel browser: ciò che segue non è più HTML
    `<!--[\\s\\S]*?(?:-->|$)`,
    `<(?<text>${TEXT_ELEMENTS})(?=[\\s/>])${ATTRIBUTES}>[\\s\\S]*?(?:</\\k<text>(?=[\\s/>])|$)`,
    `<script(?=[\\s/>])(?<attributes>${ATTRIBUTES})>(?<code>[\\s\\S]*?)</script(?=[\\s/>])`,
    `<[a-z/]${ATTRIBUTES}>`,
  ].join('|'),
  'gi',
)
const HAS_SRC = /(?:^|[\s"'/])src\s*=/i
/** Blocchi di dati: il browser non li esegue e la CSP non li riguarda */
const DATA_BLOCK = /\stype=["']?application\/(?:ld\+)?json/i

/**
 * Hash CSP degli script inline. Va chiamata solo sulle parti di HTML scritte da Nuxt e dai suoi moduli
 * (server/utils/http/page-scripts.ts), mai sul contenuto della pagina: altrimenti autorizzerebbe anche
 * uno script iniettato in un testo.
 */
export async function hashInlineScripts(sections: readonly string[]): Promise<string[]> {
  const hashes = new Set<string>()
  for (const { groups } of sections.join('\n').matchAll(SCRIPT_OR_TAG)) {
    const { attributes = '', code } = groups ?? {}
    if (!code || HAS_SRC.test(attributes) || DATA_BLOCK.test(attributes)) continue
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))
    hashes.add(`'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`)
  }
  return [...hashes].sort()
}
