/**
 * Avviso al titolare quando le email si fermano: tutte, perché è finito il tetto giornaliero, oppure
 * quelle di una sola classe. Quando parte e quante volte: server/utils/email/mailer.ts.
 */
import { defineEmailTemplate } from '../utils/email/template'

interface Data {
  projectName: string
  /** Quante email prevede il limite raggiunto */
  cap: number
  /** Classe che si è fermata (`email.ceilings` in site/limits.ts); assente se è il tetto globale */
  priority?: string
}

export const capAlertEmail = defineEmailTemplate<Data>({
  it: ({ projectName, cap, priority }) => ({
    subject: priority
      ? `Limite giornaliero raggiunto: email "${priority}"`
      : 'Tetto giornaliero di email raggiunto',
    blocks: [
      {
        type: 'paragraph',
        text: priority
          ? `Il sito ${projectName} non invia più le email di tipo "${priority}": si fermano quando le email inviate in 24 ore, di qualunque tipo, arrivano a ${cap}. Ripartono da sole quando il conteggio scende. Gli altri tipi con un limite più alto continuano a partire.`
          : `Il sito ${projectName} ha inviato ${cap} email in 24 ore, il massimo previsto. Finché il conteggio non scende, chi usa il modulo di contatto vede l’invito a scrivere o telefonare.`,
      },
      {
        type: 'paragraph',
        text: 'Se il traffico non è normale potrebbe essere un attacco: le istruzioni sono in docs/ANTI-ABUSO.md.',
      },
    ],
  }),
  en: ({ projectName, cap, priority }) => ({
    subject: priority ? `Daily limit reached: "${priority}" emails` : 'Daily email limit reached',
    blocks: [
      {
        type: 'paragraph',
        text: priority
          ? `The ${projectName} website has stopped sending "${priority}" emails: they stop when the emails sent in 24 hours, of any type, reach ${cap}. They start again by themselves when the count goes down. The other types with a higher limit are still sent.`
          : `The ${projectName} website has sent ${cap} emails in 24 hours, the maximum allowed. Until the count goes down, people using the contact form are asked to email or call instead.`,
      },
      {
        type: 'paragraph',
        text: 'If the traffic is unusual it could be an attack: see docs/ANTI-ABUSO.md.',
      },
    ],
  }),
})
