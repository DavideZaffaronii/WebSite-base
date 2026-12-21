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

const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)([^>]*)>([\s\S]*?)<\/script>/gi
/** Blocchi di dati: il browser non li esegue e la CSP non li riguarda */
const DATA_BLOCK = /\stype=["']?application\/(?:ld\+)?json/i

/**
 * Hash CSP degli script inline.
 * Va chiamata solo sulle parti di HTML scritte da Nuxt (head, bodyPrepend, bodyAppend), mai sul
 * corpo della pagina: altrimenti autorizzerebbe anche uno script iniettato in un contenuto.
 */
export async function hashInlineScripts(sections: readonly string[]): Promise<string[]> {
  const hashes = new Set<string>()
  for (const [, attributes = '', code = ''] of sections.join('\n').matchAll(INLINE_SCRIPT)) {
    if (!code || DATA_BLOCK.test(attributes)) continue
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))
    hashes.add(`'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`)
  }
  return [...hashes].sort()
}
