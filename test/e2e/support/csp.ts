/** La CSP servita, confrontata con ciò che dichiara la configurazione. */
import { createHash } from 'node:crypto'
import { security } from '../../../site/security.ts'
import type { Site } from '../../../shared/site/site-schema.ts'
import { expect } from './fixtures.ts'

export const CSP = 'content-security-policy'

/** Come sta nella CSP l'hash che autorizza uno script inline con questo codice */
export const hashOf = (code: string) =>
  `'sha256-${createHash('sha256').update(code).digest('base64')}'`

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
 * Le sole fonti ammesse lì, qualunque cosa dica la configurazione: scritte qui e non prese da
 * modules/site/checks.ts, così un controllo di configurazione allentato fa fallire questi test.
 */
const SAFE_CODE_SOURCE =
  /^(?:'self'|'none'|'wasm-unsafe-eval'|https:\/\/(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*)$/

/**
 * Direttive con i valori in ordine alfabetico. Toglie da `script-src` gli hash, l'unica parte che può
 * cambiare da una pagina all'altra: in un'altra direttiva resterebbero, e farebbero fallire il confronto.
 */
export function parseCsp(csp = ''): Record<string, string[]> {
  return Object.fromEntries(
    csp.split('; ').map((directive) => {
      const [name = '', ...values] = directive.split(' ')
      const isHash = (value: string) => name === 'script-src' && value.startsWith("'sha256-")
      return [name, values.filter((value) => !isHash(value)).sort()]
    }),
  )
}

/**
 * Ciò che la configurazione dichiara: `site/security.ts` più i domini dei servizi. Ricalcolato qui e
 * non con `resolveCspDirectives()`, che è il codice da provare. Il dominio delle immagini manca perché
 * il build dei test le serve dal sito (`MEDIA_LOCAL`).
 */
function declaredCsp(services: Site['thirdPartyServices']): Record<string, string[]> {
  const names = [security.csp, ...services.map(({ csp }) => csp)].flatMap(Object.keys)
  return Object.fromEntries(
    [...new Set(names)].map((name) => {
      const own = security.csp[name] ?? security.csp['default-src'] ?? ["'self'"]
      const added = services.flatMap(({ csp }) => (csp as Record<string, string[]>)[name] ?? [])
      return [name, [...new Set([...own, ...added])].sort()]
    }),
  )
}

/** Esattamente i valori dichiarati, né di più né di meno, e mai quelli che annullano la protezione. */
export function expectDeclaredCsp(csp: string | undefined, { thirdPartyServices }: Site): void {
  const served = parseCsp(csp)
  expect(served).toEqual(declaredCsp(thirdPartyServices))
  expect(served['object-src']).toEqual(["'none'"])
  // Senza una di queste il browser ammette tutto
  expect(served['script-src'] ?? served['default-src']).toBeDefined()
  expect(served['base-uri']).toBeDefined()
  for (const [name, values] of Object.entries(served)) {
    expect(values, name).not.toContain("'unsafe-eval'")
    if (name !== 'style-src-attr') expect(values, name).not.toContain("'unsafe-inline'")
    if (!CODE_DIRECTIVES.includes(name)) continue
    expect(values.filter((value) => !SAFE_CODE_SOURCE.test(value))).toEqual([])
  }
}
