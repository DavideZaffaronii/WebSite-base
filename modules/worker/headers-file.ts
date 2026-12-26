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

const listWeight = (sources: readonly string[]) =>
  // Ogni voce è preceduta da uno spazio
  `${sources.length}, ${sources.reduce((total, { length }) => total + length + 1, 0)} caratteri`

/**
 * Cosa fare con una riga troppo lunga. Una CSP cresce per due motivi che si risolvono in posti diversi:
 * i domini, scelti dal progetto, e gli hash degli script inline, che il build raccoglie da tutte le
 * pagine statiche e che nessuno ha scritto a mano.
 */
function shorteningAdvice(line: string): string {
  const [name, value] = [line.split(':', 1)[0]!.trim(), line.slice(line.indexOf(':') + 1)]
  if (name.toLowerCase() !== 'content-security-policy') return 'Accorcia quel valore.'
  const sources = value.split(/[\s;]+/)
  const hashes = sources.filter((source) => /^'sha(?:256|384|512)-/.test(source))
  const domains = sources.filter((source) => /^[^'].*\./.test(source))
  const heavier =
    hashes.join(' ').length > domains.join(' ').length
      ? 'Pesano di più gli hash: ce n’è uno per ogni script inline diverso nelle pagine statiche. Se una ' +
        'pagina ne ha uno suo (useHead(), un modulo, un plugin), rendilo uguale in tutte oppure ' +
        'spostalo in un file.'
      : 'Pesano di più i domini: togli quelli che non servono da site/security.ts e dai servizi di ' +
        'site/site.ts. In connect-src e img-src molti sottodomini si scrivono una volta sola: `https://*.dominio`.'
  return (
    `La CSP contiene:\n- domini: ${listWeight(domains)};\n` +
    `- hash di script inline: ${listWeight(hashes)}.\n${heavier}`
  )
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
        `${MAX_LINE_LENGTH} (${tooLong.trim().slice(0, 40)}…). ${shorteningAdvice(tooLong)}`,
    )
  }
  const ruleCount = lines.filter((line) => /^\S/.test(line) && !line.startsWith('#')).length
  if (ruleCount > MAX_RULES) {
    throw new Error(`_headers: ${ruleCount} regole, il massimo di Cloudflare è ${MAX_RULES}.`)
  }
  return content
}
