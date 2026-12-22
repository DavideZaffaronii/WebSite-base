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

interface Rule {
  path: string
  lines: string[]
}

function parseRules(content: string): Rule[] {
  const rules: Rule[] = []
  for (const line of content.split('\n')) {
    if (/^[^\s#]/.test(line)) rules.push({ path: line.trim(), lines: [] })
    else if (line.trim()) rules.at(-1)?.lines.push(line)
  }
  return rules
}

const headerNames = ({ lines }: Rule) =>
  lines.map((line) => line.trim().split(':', 1)[0]!.toLowerCase())

const covers = (general: Rule, path: string) =>
  general.path.endsWith('*') && path.startsWith(general.path.slice(0, -1))

/**
 * Cloudflare applica in ordine tutte le regole che valgono per un file e, se due impostano la stessa
 * intestazione, unisce i valori: `/_nuxt/builds/latest.json` avrebbe due durate di cache in conflitto.
 * Qui vengono prima le regole generali, a partire da `/*`, e quelle specifiche tolgono (`! Nome`) ciò
 * che sostituiscono.
 */
function resolveOverlaps(everywhere: Rule, rules: Rule[]): Rule[] {
  const ordered = [everywhere, ...rules.toSorted((a, b) => a.path.length - b.path.length)]
  return ordered.map((rule, index) => {
    const inherited = new Set(
      ordered
        .slice(0, index)
        .filter((general) => covers(general, rule.path))
        .flatMap(headerNames),
    )
    const replaced = headerNames(rule).filter((name) => inherited.has(name))
    return { ...rule, lines: [...replaced.map((name) => `  ! ${name}`), ...rule.lines] }
  })
}

/**
 * Aggiunge le intestazioni di sicurezza al `_headers` scritto da Nitro (cache di `/_nuxt/*` e
 * `routeRules` del progetto), senza sostituirlo.
 */
export function mergeHeadersFile(
  current: string,
  { headers, noindexOrigins }: HeadersFileOptions,
): string {
  const security: Rule = {
    path: '/*',
    lines: Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
  }
  const rules = [
    ...resolveOverlaps(security, parseRules(current)),
    ...noindexOrigins.map((origin) => ({
      path: `${origin}/*`,
      lines: ['  X-Robots-Tag: noindex'],
    })),
  ]
  const content = `${rules.map(({ path, lines }) => [path, ...lines].join('\n')).join('\n\n')}\n`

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
