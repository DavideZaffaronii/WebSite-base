import type { H3Event } from 'h3'

/**
 * Lavoro che prosegue dopo la risposta, così i suoi tempi e i suoi errori non si vedono da fuori.
 * Il Worker resta attivo finché non finisce. Gli errori vanno gestiti dentro `task`.
 */
export function runInBackground(event: H3Event, task: () => Promise<void>): void {
  event.waitUntil(task())
}
