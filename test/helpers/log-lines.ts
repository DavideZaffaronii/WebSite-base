import type { LogEvent } from '../../server/utils/abuse/log.ts'
import { BASE_LOG_EVENTS } from '../../shared/site/log-events-schema.ts'

/** Campi di `LogEvent`. Un campo in più nel tipo, o uno di meno qui, è un errore di tipo. */
const LOG_FIELDS: Record<keyof LogEvent, true> = {
  event: true,
  reason: true,
  purpose: true,
  ip: true,
  detail: true,
  count: true,
}

/** Un indirizzo email, un IPv4, un IPv6 abbreviato (`::`) o per esteso */
const PERSONAL_DATA = /@|\b(?:\d{1,3}\.){3}\d{1,3}\b|::|(?:\b[0-9a-f]{1,4}:){3}/i

export type LogLine = Record<string, unknown>

/**
 * Eventi scritti nel log di un Worker, una riga JSON l'uno, tra i messaggi e i colori di Wrangler.
 * Una riga con un evento illeggibile lancia un errore: saltarla nasconderebbe un problema.
 */
export const parseLogLines = (log: string): LogLine[] =>
  log
    .split('\n')
    .filter((line) => line.includes('"event":'))
    .map((line) => JSON.parse(/\{.*\}/.exec(line)?.[0] ?? line) as LogLine)

/**
 * Cosa non va in una riga scritta da `logEvent`: nome non dichiarato, campo fuori elenco, dato
 * personale riconoscibile. Vale allo stesso modo per gli eventi della base e per quelli del progetto.
 */
export function findLogLineProblems(line: LogLine, projectEvents: readonly string[]): string[] {
  const problems: string[] = []
  const event = String(line.event)
  if (![...BASE_LOG_EVENTS, ...projectEvents].includes(event)) {
    problems.push(`evento non dichiarato: ${event}`)
  }
  for (const [field, value] of Object.entries(line)) {
    if (!Object.hasOwn(LOG_FIELDS, field)) problems.push(`${event}: campo non ammesso: ${field}`)
    // Il valore non si ripete nel messaggio: finirebbe nel resoconto dei test
    else if (field === 'count') {
      if (!Number.isSafeInteger(value) || Number(value) < 0) {
        problems.push(`${event}: count non è un conteggio`)
      }
    } else if (typeof value !== 'string') problems.push(`${event}: ${field} non è un testo`)
    else if (field === 'ip' ? !/^[0-9a-f]{16}$/.test(value) : PERSONAL_DATA.test(value)) {
      problems.push(`${event}: ${field} contiene un dato personale`)
    }
  }
  return problems
}
