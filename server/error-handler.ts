/**
 * Gestione degli errori in produzione: risponde Nuxt, come di consueto, ma il log lo scriviamo noi.
 * Quello predefinito contiene URL completo di query string e messaggio dell'errore, dove possono
 * finire dati personali. Qui restano percorso (senza parti variabili), tipo di errore e punto del codice.
 */
import { send, setResponseHeaders, setResponseStatus } from 'h3'
import { defineNitroErrorHandler } from 'nitropack/runtime'
import nuxtErrorHandler from '#nuxt-error-handler'
import { describeError, describePath } from './utils/http/describe-error'

export default defineNitroErrorHandler(async (error, event, { defaultHandler }) => {
  if (error.unhandled || error.fatal) {
    const path = describePath(event.path)
    // eslint-disable-next-line no-console -- campi propri (percorso, tipo, punti del codice), già senza dati della richiesta
    console.error(JSON.stringify({ event: 'server_error', path, ...describeError(error) }))
  }
  const silentHandler: typeof defaultHandler = (cause, target, options) =>
    defaultHandler(cause, target, { ...options, silent: true })

  await nuxtErrorHandler(error, event, { defaultHandler: silentHandler })
  if (event.handled) return
  // Richieste JSON: Nuxt le lascia al gestore di Nitro
  const { status, statusText, headers, body } = await silentHandler(error, event, { json: true })
  setResponseHeaders(event, headers)
  setResponseStatus(event, status, statusText)
  return send(event, typeof body === 'string' ? body : JSON.stringify(body))
})
