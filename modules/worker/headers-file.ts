/** Limiti di Cloudflare per il file `_headers` */
const MAX_LINE_LENGTH = 2000
const MAX_RULES = 100

interface HeadersFileOptions {
  headers: Record<string, string>
  /** Origini di anteprima: le loro pagine non devono comparire nei motori di ricerca */
  noindexOrigins: string[]
}

/** Indirizzi *.workers.dev: li usa solo l'ambiente di anteprima */
export const WORKERS_DEV_ORIGIN = 'https://:worker.:account.workers.dev'

/**
 * Cloudflare somma le regole che valgono per lo stesso file. Nitro ne scrive una generale per
 * `/_nuxt/*` e altre per le sue sottocartelle: senza `! Cache-Control` un file riceverebbe due
 * durate di cache in conflitto.
 */
const detachSharedCache = (rules: string) =>
  rules.replace(/^(\/_nuxt\/[^\n*]+\/\*)$/gm, '$1\n  ! Cache-Control')

/**
 * Aggiunge le intestazioni di sicurezza al `_headers` scritto da Nitro (cache di `/_nuxt/*`), senza
 * sostituirlo.
 */
export function mergeHeadersFile(
  current: string,
  { headers, noindexOrigins }: HeadersFileOptions,
): string {
  const rules = [
    ['/*', ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`)].join('\n'),
    ...noindexOrigins.map((origin) => `${origin}/*\n  X-Robots-Tag: noindex`),
  ]
  const content = `${[detachSharedCache(current.trim()), ...rules].filter(Boolean).join('\n\n')}\n`

  const lines = content.split('\n')
  const tooLong = lines.find((line) => line.length > MAX_LINE_LENGTH)
  if (tooLong) {
    throw new Error(
      `_headers: riga di ${tooLong.length} caratteri, il massimo di Cloudflare è ` +
        `${MAX_LINE_LENGTH} (${tooLong.trim().slice(0, 40)}…). Riduci i domini della CSP.`,
    )
  }
  const ruleCount = lines.filter((line) => /^\S/.test(line) && !line.startsWith('#')).length
  if (ruleCount > MAX_RULES) {
    throw new Error(`_headers: ${ruleCount} regole, il massimo di Cloudflare è ${MAX_RULES}.`)
  }
  return content
}
