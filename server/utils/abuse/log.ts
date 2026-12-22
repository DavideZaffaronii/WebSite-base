import type { BaseLogEvent } from '../../../shared/site/log-events-schema'
import type { logEvents } from '../../../site/log-events'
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
 * distrazione. Mai email, nomi, messaggi o IP in chiaro. Un progetto aggiunge nomi, non campi.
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
}

/** Una riga JSON per evento: si filtra nella dashboard di Cloudflare (docs/ANTI-ABUSO.md). */
export function logEvent(event: LogEvent): void {
  console.warn(JSON.stringify(event))
}
