/**
 * Valori di wrangler.jsonc che un progetto eredita dal template da cui nasce e che deve cambiare. Con
 * quelli di un altro il deploy riesce lo stesso, e i due siti si trovano a condividere contatori,
 * immagini o dati. Quelli della base sono qui, quelli di un template in site/template.ts.
 */
import type { Templates } from '../../shared/site/template-schema.ts'

/** Il primo livello di wrangler.jsonc: solo sviluppo locale, non si pubblica mai */
export const LOCAL_ENV = ''

/** `workerName` della base in site/site.ts: un template e ogni progetto ne hanno uno loro */
export const BASE_WORKER_NAME = 'web-base'

/**
 * Con lo stesso `name` un deploy sostituisce il Worker dell'altro sito; con lo stesso bucket
 * `yarn media:sync --prune` cancella le immagini dell'altro. Il dominio di `routes` non c'è: finisce in
 * `.example`, che non esiste, quindi al deploy dà un errore, e un template può tenerlo com'è.
 */
export const BASE_VALUES = {
  name: ['web-base-local', 'web-base', 'web-base-preview'],
  namespace_id: ['1000', '1001', '1002'],
  bucket_name: ['web-base-media-local', 'web-base-media', 'web-base-media-preview'],
}

/**
 * Campi di wrangler.jsonc che indicano una risorsa per nome o per numero in tutto l'account: contatori
 * (`ratelimits`), bucket, D1, KV e Hyperdrive (`id`), code, Vectorize, Analytics Engine. Non `name`, che
 * si chiama così anche in ogni binding: quello del Worker lo confronta `yarn lint` con site/site.ts. Non i
 * Durable Object, che appartengono al loro Worker, né domini e indirizzi: quelli di esempio finiscono in
 * `.example`, che non esiste, e al deploy o al primo invio danno un errore.
 */
const ACCOUNT_WIDE_KEYS = [
  ...['namespace_id', 'bucket_name', 'database_name', 'database_id', 'id'],
  ...['queue', 'index_name', 'dataset'],
]

/**
 * Gli identificativi che per Cloudflare sono numeri interi, anche se scritti tra virgolette. Gli altri
 * sono nomi, UUID o codici di lunghezza fissa: lì "0123" e "123" sono due valori diversi.
 */
const NUMERIC_KEYS = ['namespace_id']

/**
 * Il valore da confrontare: "01001", " 1001" e "1001.0" sono il numero 1001. Quali di queste forme
 * Cloudflare accetti non è documentato: se ne accetta una, il contatore è quello. Si tengono le cifre e
 * non un numero di JavaScript, che oltre 2^53 ne confonderebbe due vicini.
 */
export function canonicalValue(key: string, value: string): string {
  if (!NUMERIC_KEYS.includes(key)) return value
  return /^\+?0*(\d+)(?:\.0*)?$/.exec(value.trim())?.[1] ?? value
}

const includesValue = (key: string, values: readonly string[], value: string) =>
  values.some((item) => canonicalValue(key, item) === canonicalValue(key, value))

/** Come il valore è scritto nel file, e quanto vale se è scritto in un altro modo */
function describeValue(key: string, value: string): string {
  const canonical = canonicalValue(key, value)
  return canonical === value ? value : `${JSON.stringify(value)}, cioè ${canonical}`
}

interface Found {
  key: string
  value: string
  /** Es. `ratelimits.BURST_LIMITER`; per un campo di primo livello, come `name`, "il blocco" */
  place: string
}

const isObject = (node: unknown): node is Record<string, unknown> =>
  typeof node === 'object' && node !== null

/** Come si riconosce un elemento di un elenco: dal nome del binding, se ce l'ha */
const labelOf = (item: unknown, index: string) => {
  const { name, binding } = isObject(item) ? item : {}
  return [name, binding].find((label) => typeof label === 'string') ?? index
}

/** Ogni valore scritto sotto uno di quei campi, a qualsiasi profondità. */
function findValues(node: unknown, keys: readonly string[], path: string[] = []): Found[] {
  if (!isObject(node)) return []
  return Object.entries(node).flatMap(([key, value]) => {
    if (typeof value === 'string') {
      return keys.includes(key) && value
        ? [{ key, value, place: path.join('.') || 'il blocco' }]
        : []
    }
    return findValues(value, keys, [
      ...path,
      Array.isArray(node) ? String(labelOf(value, key)) : key,
    ])
  })
}

/**
 * Cosa fare con un valore rimasto. Per i campi della base lo dice DEPLOY.md al passo 2. Degli altri (un
 * database, un indirizzo) sa solo il template che li dichiara: lo scrive in `hints` di site/template.ts,
 * altrimenti si rimanda ai suoi passi, che stanno in fondo alla stessa guida.
 */
const ACCOUNT_WIDE_HINT =
  "scegline uno che nessun altro progetto dell'account usa (docs/DEPLOY.md, passo 2)"
const BASE_HINTS: Record<string, string> = Object.fromEntries(
  Object.keys(BASE_VALUES).map((key) => [key, ACCOUNT_WIDE_HINT]),
)
const PROJECT_HINT =
  'sostituiscilo con quello di questo progetto (docs/DEPLOY.md, "Passi del progetto")'

interface Origin {
  label: string
  workerName: string
  examples: Record<string, string[]>
  hints?: Record<string, string>
}

/** Da chi un progetto con questo nome ha ereditato valori da cambiare: la base e i template, mai lui stesso. */
function inheritedExamples(workerName: string, templates: Templates) {
  const origins: Origin[] = [
    { label: 'della base', workerName: BASE_WORKER_NAME, examples: BASE_VALUES },
    ...templates.map((template) => ({
      label: `del template "${template.workerName}"`,
      ...template,
    })),
  ]
  return origins.filter((origin) => origin.workerName !== workerName)
}

/** Se `findLeftovers` segnala già questo valore: chi fa un altro controllo sullo stesso può tacere. */
export const isLeftover = (
  key: string,
  value: string,
  workerName: string,
  templates: Templates = [],
): boolean =>
  inheritedExamples(workerName, templates).some(({ examples }) =>
    includesValue(key, examples[key] ?? [], value),
  )

/** Valori della base o di un template rimasti in un progetto che ha un altro nome. */
export function findLeftovers(
  config: object,
  workerName: string,
  templates: Templates = [],
): string[] {
  return inheritedExamples(workerName, templates).flatMap(({ label, examples, hints = {} }) =>
    Object.entries(examples).flatMap(([field, values]) =>
      findValues(config, [field])
        .filter(({ value }) => includesValue(field, values, value))
        .map(({ key, value, place }) => {
          const hint = hints[key] ?? BASE_HINTS[key] ?? PROJECT_HINT
          return `${place} ha ancora il ${key} ${label} (${describeValue(key, value)}): ${hint}`
        }),
    ),
  )
}

/** I valori rimasti in ogni ambiente che si pubblica. */
export const findPublishedLeftovers = (
  configs: Record<string, object>,
  workerName: string,
  templates: Templates,
): string[] =>
  Object.entries(configs)
    .filter(([env]) => env !== LOCAL_ENV)
    .flatMap(([env, config]) =>
      findLeftovers(config, workerName, templates).map((problem) => `${env} → ${problem}`),
    )

/**
 * Nel template stesso: l'elenco deve dire esattamente ciò che c'è in wrangler.jsonc. Un valore cambiato o
 * aggiunto senza aggiornarlo passerebbe a ogni progetto senza che nessun controllo lo riconosca.
 */
export function findOutdatedExamples(
  configs: Record<string, object>,
  workerName: string,
  templates: Templates,
): string[] {
  const own = templates.find((template) => template.workerName === workerName)
  if (!own) return []
  const declares = (key: string, value: string) =>
    includesValue(key, own.examples[key] ?? [], value)
  const undeclared = Object.entries(configs)
    .filter(([env]) => env !== LOCAL_ENV)
    .flatMap(([env, config]) =>
      findValues(config, ACCOUNT_WIDE_KEYS)
        .filter(({ key, value }) => !declares(key, value))
        .map(
          ({ key, value, place }) =>
            `${env} → ${place} ha un ${key} che manca in site/template.ts (${value}): aggiungilo, o i progetti nati da questo template lo terranno senza saperlo`,
        ),
    )
  const stale = Object.entries(own.examples).flatMap(([key, values]) => {
    const used = Object.values(configs).flatMap((config) => findValues(config, [key]))
    return values
      .filter((value) => !used.some((found) => includesValue(key, [value], found.value)))
      .map((value) => `site/template.ts → ${key}: "${value}" non è più in questo file: toglilo`)
  })
  return [...undeclared, ...stale]
}
