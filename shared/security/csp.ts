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
const SCRIPT_OR_TAG = new RegExp(
  `<!--[\\s\\S]*?-->|<script(?=[\\s/>])(${ATTRIBUTES})>([\\s\\S]*?)</script(?=[\\s/>])|<[a-z/]${ATTRIBUTES}>`,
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
  for (const [, attributes = '', code] of sections.join('\n').matchAll(SCRIPT_OR_TAG)) {
    if (!code || HAS_SRC.test(attributes) || DATA_BLOCK.test(attributes)) continue
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))
    hashes.add(`'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`)
  }
  return [...hashes].sort()
}
