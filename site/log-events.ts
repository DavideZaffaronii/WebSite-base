/**
 * Eventi che il progetto scrive nei log, oltre a quelli della base. Regole ed esempio completo:
 * docs/ANTI-ABUSO.md ("Registrare eventi del progetto").
 *
 * Qui si dichiarano solo i nomi: minuscole, cifre e trattini bassi, diversi da quelli della base
 * (lo controllano i tipi, `yarn lint` e il build). I campi restano quelli di `LogEvent` in
 * server/utils/abuse/log.ts. Mai email, nomi di persone, testi scritti dagli utenti, IP in chiaro,
 * token o segreti, in nessun campo.
 *
 * Esempio:
 *   export const logEvents = defineLogEvents(['hibp_unavailable', 'cleanup_finished'])
 *
 *   logEvent({ event: 'hibp_unavailable', purpose: 'register', detail: 'timeout' })
 */
import { defineLogEvents } from '../shared/site/log-events-schema.ts'

export const logEvents = defineLogEvents([])
