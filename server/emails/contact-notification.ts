/** Notifica al titolare: un messaggio dal form di contatto. */
import type { Contact } from '../../shared/schemas/contact'
import { defineEmailTemplate } from '../utils/email/template'

interface Data {
  contact: Contact
  /** Lingua del sito usata da chi scrive */
  visitorLanguage: string
  sentAt: string
  /** Versione dell'informativa in vigore: insieme alla data documenta il consenso marketing */
  policyVersion: number
}

export const contactNotificationEmail = defineEmailTemplate<Data>({
  it: ({ contact, visitorLanguage, sentAt, policyVersion }) => ({
    subject: 'Nuovo messaggio dal sito',
    blocks: [
      { type: 'paragraph', text: 'Hai ricevuto un messaggio dal modulo di contatto del sito.' },
      {
        type: 'details',
        rows: [
          ['Nome', contact.name],
          ['Email', contact.email],
          ['Telefono', contact.phone || 'non indicato'],
          ['Lingua', visitorLanguage],
          ['Data', sentAt],
          [
            'Consenso marketing',
            contact.marketing
              ? `sì, il ${sentAt} (versione ${policyVersion} dell’informativa)`
              : 'no: non inviare comunicazioni commerciali',
          ],
        ],
      },
      { type: 'quote', text: contact.message },
      { type: 'paragraph', text: 'Per rispondere basta usare "Rispondi" in questa email.' },
    ],
  }),
  en: ({ contact, visitorLanguage, sentAt, policyVersion }) => ({
    subject: 'New message from the website',
    blocks: [
      { type: 'paragraph', text: 'You have received a message from the website contact form.' },
      {
        type: 'details',
        rows: [
          ['Name', contact.name],
          ['Email', contact.email],
          ['Phone', contact.phone || 'not provided'],
          ['Language', visitorLanguage],
          ['Date', sentAt],
          [
            'Marketing consent',
            contact.marketing
              ? `yes, on ${sentAt} (privacy policy version ${policyVersion})`
              : 'no: do not send commercial communications',
          ],
        ],
      },
      { type: 'quote', text: contact.message },
      { type: 'paragraph', text: 'To answer, simply reply to this email.' },
    ],
  }),
})
