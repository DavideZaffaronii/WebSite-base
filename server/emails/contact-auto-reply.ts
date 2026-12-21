/**
 * Risposta automatica a chi scrive (disattivata: `email.autoReply` in site/site.ts). Il testo è
 * fisso: niente nome né messaggio, altrimenti chiunque potrebbe usare il sito per far arrivare un
 * proprio testo a terzi. Il tipo dei dati non contiene nulla di ciò che ha scritto la persona.
 */
import { defineEmailTemplate } from '../utils/email/template'

interface Data {
  companyName: string
  email: string
  phone: string
}

export const contactAutoReplyEmail = defineEmailTemplate<Data>({
  it: ({ companyName, email, phone }) => ({
    subject: 'Abbiamo ricevuto il tuo messaggio',
    blocks: [
      {
        type: 'paragraph',
        text: `Grazie per averci scritto. Abbiamo ricevuto il messaggio inviato dal sito di ${companyName} e risponderemo il prima possibile.`,
      },
      { type: 'paragraph', text: `Per urgenze: ${email}, ${phone}.` },
      {
        type: 'paragraph',
        text: 'Se non hai scritto tu, qualcuno ha indicato per errore questo indirizzo: puoi ignorare questa email.',
      },
    ],
  }),
  en: ({ companyName, email, phone }) => ({
    subject: 'We have received your message',
    blocks: [
      {
        type: 'paragraph',
        text: `Thank you for contacting us. We have received the message sent from the ${companyName} website and will reply as soon as possible.`,
      },
      { type: 'paragraph', text: `For urgent matters: ${email}, ${phone}.` },
      {
        type: 'paragraph',
        text: 'If you did not write to us, someone entered this address by mistake: you can ignore this email.',
      },
    ],
  }),
})
