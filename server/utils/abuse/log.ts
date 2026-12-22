import {
  BASE_LOG_EVENTS,
  UNDECLARED_LOG_EVENT,
  type BaseLogEvent,
} from '../../../shared/site/log-events-schema'
import { logEvents } from '../../../site/log-events'
import { hmac } from './hmac'

const DAY_MS = 86_400_000

/**
 * Impronta di un IP per i log. La chiave cambia ogni giorno: gli eventi di oggi si possono collegare
 * tra loro, quelli di giorni diversi no. Senza LOG_HMAC_KEY non si risale all'indirizzo.
 */
export async function hashForLog(secret: string, ipKey: string, now: number): Promise<string> {
  const day = new Date(Math.floor(now / DAY_MS) * DAY_MS).toISOString().slice(0, 10)
  const dailyKey = await hmac(secret, 'log-day', day)
  return (await hmac(dailyKey, 'log-ip', ipKey)).slice(0, 16)
}

/**
 * Nomi dichiarati in site/log-events.ts. Un elenco di cui TypeScript non conosce i nomi (`string[]`)
 * vale come vuoto: altrimenti `logEvent` accetterebbe qualunque testo.
 */
export type ProjectLogEvent<Names extends readonly string[] = typeof logEvents> =
  string extends Names[number] ? never : Names[number]

/**
 * Nomi e campi ammessi nei log: elenchi chiusi, così un dato personale non ci finisce per
 * distrazione. Un progetto aggiunge nomi, non campi. `logEvent` fa rispettare gli elenchi anche a
 * runtime, ma il contenuto di un testo ammesso è responsabilità di chi scrive: mai email, nomi,
 * messaggi o IP in chiaro.
 */
export interface LogEvent<ProjectEvent extends string = ProjectLogEvent> {
  event: BaseLogEvent | ProjectEvent
  /** Controllo che ha bloccato la richiesta, es. "quota:contactPerIp" */
  reason?: string
  /** Endpoint o scopo, es. "contact" */
  purpose?: string
  /** Impronta giornaliera dell'IP, da `hashForLog` */
  ip?: string
  /** Dettaglio tecnico: tipo di errore, codice HTTP, nomi di variabili */
  detail?: string
  /**
   * Quante cose: un intero da zero in su, es. `count: deletedRows`. Mai un numero che indica una
   * persona o un momento: telefono, identificativo (`count: userId`), orario (`count: Date.now()`)
   */
  count?: number
}

/**
 * Più del doppio del testo più lungo scritto dalla base. Oltre non è più un codice, ma un messaggio o
 * una risposta intera: si sostituisce tutto, perché anche l'inizio può contenere dati personali
 */
const MAX_TEXT_LENGTH = 300
const IP_FINGERPRINT = /^[0-9a-f]{16}$/
const DECLARED_EVENTS: ReadonlySet<unknown> = new Set([...BASE_LOG_EVENTS, ...logEvents])

const safeText = (value: unknown) => {
  if (typeof value !== 'string') return undefined
  return value.length > MAX_TEXT_LENGTH ? `[oltre ${MAX_TEXT_LENGTH} caratteri]` : value
}

/**
 * Divide un elenco di nomi scritti nel codice o nella configurazione (es. variabili d'ambiente) in
 * testi che stanno nel limite di un campo, da scrivere una riga per parte: con molti nomi insieme il
 * testo unico verrebbe sostituito proprio quando serve leggerlo. Se l'elenco sta nel limite resta un
 * testo solo. Non è un modo per scrivere testi lunghi: un elemento oltre il limite resta tale, e
 * `logEvent` lo sostituisce.
 *
 *   for (const detail of splitNames(error.variables)) logEvent({ event: 'config_error', detail })
 */
export function splitNames(names: readonly string[]): string[] {
  const parts: string[] = []
  for (const name of names) {
    const joined = `${parts.at(-1)},${name}`
    if (parts.length > 0 && joined.length <= MAX_TEXT_LENGTH) parts[parts.length - 1] = joined
    else parts.push(name)
  }
  return parts.length > 0 ? parts : ['']
}

/** Valore da scrivere per ogni campo ammesso; `undefined` = il campo si scarta. */
const FIELDS: Record<keyof LogEvent, (value: unknown) => unknown> = {
  event: (value) => (DECLARED_EVENTS.has(value) ? value : undefined),
  reason: safeText,
  purpose: safeText,
  ip: (value) => (typeof value === 'string' && IP_FINGERPRINT.test(value) ? value : undefined),
  detail: safeText,
  count: (value) => (Number.isSafeInteger(value) && Number(value) >= 0 ? value : undefined),
}

/** Campi ammessi di un evento, oppure `null` se il nome non è dichiarato o l'oggetto non si legge. */
function allowedFields(event: unknown): Record<string, unknown> | null {
  try {
    const line = Object.fromEntries(
      Object.entries(event ?? {}).flatMap(([field, value]) => {
        const safe = Object.hasOwn(FIELDS, field)
          ? FIELDS[field as keyof LogEvent](value)
          : undefined
        return safe === undefined ? [] : [[field, safe]]
      }),
    )
    return Object.hasOwn(line, 'event') ? line : null
  } catch {
    // Un getter o un Proxy che lancia un errore: nemmeno il suo messaggio va nei log
    return null
  }
}

/**
 * Separatori di riga che `JSON.stringify` non trasforma, a differenza di `\n` e `\r`: per alcuni
 * programmi che leggono i log riga per riga sono un a capo. Scritti come `\u2028` il testo resta lo
 * stesso e la riga resta una
 */
const LINE_SEPARATORS = /[\u0085\u2028\u2029]/g
const escapeSeparator = (separator: string) =>
  `\\u${separator.charCodeAt(0).toString(16).padStart(4, '0')}`

/**
 * Una riga JSON per evento: si filtra nella dashboard di Cloudflare (docs/ANTI-ABUSO.md).
 *
 * I tipi non vedono un campo in più arrivato con `...oggetto` o da una variabile: qui si scrive solo
 * ciò che è in elenco e del tipo giusto, nell'ordine ricevuto. Non lancia mai un errore, nemmeno se
 * l'oggetto ricevuto ne lancia uno quando viene letto: un log non deve far fallire la richiesta. Con
 * un nome non dichiarato resta una riga fissa, senza nulla di ciò che è arrivato: scartarla del tutto
 * nasconderebbe il difetto. Un testo non può spezzare la riga: gli a capo diventano `\n`, `\u2028`…
 */
export function logEvent(event: LogEvent): void {
  const line = JSON.stringify(allowedFields(event) ?? { event: UNDECLARED_LOG_EVENT })
  // eslint-disable-next-line no-console -- è il punto d'uscita dei log: tutti gli altri passano di qui
  console.warn(line.replace(LINE_SEPARATORS, escapeSeparator))
}
