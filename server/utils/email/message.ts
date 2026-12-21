/**
 * Email pronta per l'invio. Il mittente non c'è di proposito: è sempre quello di site/site.ts.
 * Non esiste neanche un campo per intestazioni libere, così nessuno può aggiungerne.
 */
import { z } from 'zod'
import { isSafeLine } from '../../../shared/text'

const headerValue = z.string().min(1).refine(isSafeLine)
/** Un solo indirizzo, senza nome visualizzato */
const address = headerValue.max(254).pipe(z.email())

export const emailMessageSchema = z.strictObject({
  to: address,
  /** A chi arriva la risposta, es. chi ha scritto nel form */
  replyTo: address.optional(),
  subject: headerValue.max(200),
  html: z.string().min(1),
  text: z.string().min(1),
  /** Tipo di email, per le statistiche del provider: es. "contact" */
  tag: z.string().regex(/^[a-z0-9-]+$/),
})
export type EmailMessage = z.output<typeof emailMessageSchema>

export interface EmailSender {
  name: string
  address: string
}

export interface EmailTransport {
  /** Termina senza errori solo se il provider ha accettato l'email. */
  send: (message: EmailMessage, sender: EmailSender, signal: AbortSignal) => Promise<void>
}

/** `detail` finisce nei log: codice HTTP o tipo di errore, mai il testo ricevuto dal provider. */
export class EmailError extends Error {
  override name = 'EmailError'
  readonly detail: string

  constructor(detail: string) {
    super(`Email non inviata: ${detail}`)
    this.detail = detail
  }
}
