/** Avviso al titolare quando si raggiunge il tetto giornaliero di email. Al massimo uno al giorno. */
import { defineEmailTemplate } from '../utils/email/template'

interface Data {
  projectName: string
  cap: number
}

export const capAlertEmail = defineEmailTemplate<Data>({
  it: ({ projectName, cap }) => ({
    subject: 'Tetto giornaliero di email raggiunto',
    blocks: [
      {
        type: 'paragraph',
        text: `Il sito ${projectName} ha inviato ${cap} email in 24 ore, il massimo previsto. Finché il conteggio non scende, chi usa il modulo di contatto vede l’invito a scrivere o telefonare.`,
      },
      {
        type: 'paragraph',
        text: 'Se il traffico non è normale potrebbe essere un attacco: le istruzioni sono in docs/ANTI-ABUSO.md.',
      },
    ],
  }),
  en: ({ projectName, cap }) => ({
    subject: 'Daily email limit reached',
    blocks: [
      {
        type: 'paragraph',
        text: `The ${projectName} website has sent ${cap} emails in 24 hours, the maximum allowed. Until the count goes down, people using the contact form are asked to email or call instead.`,
      },
      {
        type: 'paragraph',
        text: 'If the traffic is unusual it could be an attack: see docs/ANTI-ABUSO.md.',
      },
    ],
  }),
})
