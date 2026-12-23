import type { BrevoEmail, BrevoMode } from '../../../scripts/lib/fake-services.ts'
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import { site } from '../../../site/site.ts'

interface MailpitAddress {
  Name: string
  Address: string
}
export interface MailpitMessage {
  ID: string
  From: MailpitAddress
  To: MailpitAddress[]
  ReplyTo: MailpitAddress[]
  Subject: string
  Text: string
  HTML: string
}

/** Oggetti e testi delle email al titolare: arrivano nella lingua predefinita del sito */
export const OWNER_EMAILS = {
  it: {
    contact: 'Nuovo messaggio dal sito',
    capReached: 'Tetto giornaliero di email raggiunto',
    noMarketing: 'non inviare comunicazioni commerciali',
  },
  en: {
    contact: 'New message from the website',
    capReached: 'Daily email limit reached',
    noMarketing: 'do not send commercial communications',
  },
}[site.defaultLocale]

const mailpit = localUrl(ports.mailpitHttp)

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return (await response.json()) as T
}

/** Email ricevute da Mailpit con questo indirizzo nel Reply-To. */
export async function mailpitMessagesFrom(replyTo: string): Promise<MailpitMessage[]> {
  const { messages } = await getJson<{ messages: MailpitMessage[] }>(
    `${mailpit}/api/v1/messages?limit=200`,
  )
  const found = messages.filter(({ ReplyTo }) => ReplyTo.some(({ Address }) => Address === replyTo))
  return Promise.all(
    found.map(({ ID }) => getJson<MailpitMessage>(`${mailpit}/api/v1/message/${ID}`)),
  )
}

/** Tutte le intestazioni di un messaggio, come arrivano al destinatario. */
export const mailpitHeaders = (id: string) =>
  getJson<Record<string, string[]>>(`${mailpit}/api/v1/message/${id}/headers`)

const fakeServices = localUrl(ports.fakeServices)

/** Svuota il finto Brevo e sceglie come risponderà. */
export async function resetBrevo(mode: BrevoMode = 'ok'): Promise<void> {
  await fetch(`${fakeServices}/__test/reset`, { method: 'PUT', body: JSON.stringify({ mode }) })
}

export const brevoEmails = () => getJson<BrevoEmail[]>(`${fakeServices}/__test/emails`)

/** Quante volte il sito ha provato a inviare, anche se il finto Brevo ha risposto con un guasto. */
export const brevoAttempts = () => getJson<number>(`${fakeServices}/__test/attempts`)
