/**
 * Campi del form di contatto: stesso schema nel browser (useContactForm) e sul server
 * (server/api/contact.post.ts). Come aggiungere un campo: docs/FORM-CONTATTO.md.
 *
 * I messaggi sono codici: il testo per le persone è in i18n/locales, `contact.fieldErrors`.
 */
import { z } from 'zod'
import { normalizeEmail } from '../email-address.ts'
import { countLinks, hasOnlyLinks, isSafeLine, isSafeText, normalizeText } from '../text.ts'

// Senza questa opzione Zod prova a usare eval, che la CSP blocca e segnala come violazione
z.config({ jitless: true })

export type ContactFieldError =
  | 'required'
  | 'too_long'
  | 'invalid_email'
  | 'invalid_phone'
  | 'invalid_characters'
  | 'too_many_links'
  | 'only_links'

export interface ContactLimits {
  nameMaxLength: number
  emailMaxLength: number
  messageMaxLength: number
  maxLinks: number
}

/** Un solo errore per campo: il primo controllo fallito ferma i successivi. */
const stopWith = (error: ContactFieldError) => ({ error, abort: true })

/** Prefisso internazionale con `+` o `00`; senza prefisso il numero è italiano. */
function toE164(phone: string): string {
  const digits = phone.replace(/[\s().\-/]/g, '').replace(/^00/, '+')
  return digits.startsWith('+') || digits === '' ? digits : `+39${digits}`
}

export function createContactSchema(limits: ContactLimits) {
  const line = (maxLength: number) =>
    z
      .string(stopWith('required'))
      // Prima di togliere gli spazi: un "\r\n" finale va rifiutato, non corretto
      .refine(isSafeLine, stopWith('invalid_characters'))
      .overwrite(normalizeText)
      .max(maxLength, stopWith('too_long'))

  return z.strictObject({
    name: line(limits.nameMaxLength).min(1, stopWith('required')),
    email: line(limits.emailMaxLength)
      .min(1, stopWith('required'))
      .overwrite(normalizeEmail)
      // Di nuovo: la normalizzazione può allungare il testo (es. il carattere "ﬃ" diventa "ffi")
      .max(limits.emailMaxLength, stopWith('too_long'))
      .check(z.email(stopWith('invalid_email'))),
    /** Facoltativo; vuoto oppure in formato E.164 */
    phone: line(40)
      .overwrite(toE164)
      .regex(/^(?:\+[1-9]\d{6,14})?$/, stopWith('invalid_phone'))
      .default(''),
    message: z
      .string(stopWith('required'))
      .refine(isSafeText, stopWith('invalid_characters'))
      .overwrite(normalizeText)
      .min(1, stopWith('required'))
      .max(limits.messageMaxLength, stopWith('too_long'))
      .refine((text) => countLinks(text) <= limits.maxLinks, stopWith('too_many_links'))
      .refine((text) => !hasOnlyLinks(text), stopWith('only_links')),
    /** Consenso facoltativo e separato: assente vale "no" */
    marketing: z.boolean().default(false),
  })
}

type ContactSchema = ReturnType<typeof createContactSchema>
/** Dati controllati e normalizzati */
export type Contact = z.output<ContactSchema>
/** Dati come vengono scritti nel form */
export type ContactInput = Required<z.input<ContactSchema>>
export type ContactField = keyof ContactInput
