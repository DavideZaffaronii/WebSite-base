import { z } from 'zod'

/** Eventi scritti dalla base con `logEvent` (server/utils/abuse/log.ts). */
export const BASE_LOG_EVENTS = [
  'abuse_block',
  'quota_store_error',
  'email_error',
  'email_cap_reached',
  'config_error',
  'dns_check_error',
] as const
export type BaseLogEvent = (typeof BASE_LOG_EVENTS)[number]

/** Scritto da `logEvent` al posto di un nome non dichiarato: indica un errore nel codice */
export const UNDECLARED_LOG_EVENT = 'undeclared_event'

/** Nomi che un progetto non può usare: `server_error` lo scrive da sé server/error-handler.ts */
const RESERVED_LOG_EVENTS = [...BASE_LOG_EVENTS, 'server_error', UNDECLARED_LOG_EVENT] as const
type ReservedLogEvent = (typeof RESERVED_LOG_EVENTS)[number]

/** Minuscole, cifre e trattini bassi: un nome fisso, dove non entra un indirizzo o un testo. */
const LOG_EVENT_NAME = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/

export const logEventsSchema = z
  .array(
    z
      .string()
      .max(50, 'nome troppo lungo: al massimo 50 caratteri')
      .regex(LOG_EVENT_NAME, 'nome non valido: solo minuscole, cifre e _ (es. servizio_giu)'),
  )
  .superRefine((names, context) => {
    names.forEach((name, index) => {
      const reject = (message: string) =>
        context.addIssue({ code: 'custom', path: [index], message })
      if ((RESERVED_LOG_EVENTS as readonly string[]).includes(name)) {
        reject(`"${name}" è già un evento della base`)
      }
      if (names.indexOf(name) !== index) reject(`evento ripetuto: ${name}`)
    })
  })

/** Al posto di un nome della base il tipo mette una spiegazione, che compare nell'errore. */
type WithoutReserved<Names extends readonly string[]> = {
  [Index in keyof Names]: Names[Index] extends ReservedLogEvent
    ? `"${Names[Index]}" è già un evento della base`
    : Names[Index]
}

/** Conserva i nomi degli eventi, così `logEvent` rifiuta quelli non dichiarati. */
export const defineLogEvents = <const Names extends readonly string[]>(
  names: Names & WithoutReserved<Names>,
): Names => names
