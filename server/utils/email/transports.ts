/** Provider email. Aggiungerne uno: docs/EMAIL.md. Solo HTTP: i Worker non hanno SMTP. */
import type { RuntimeEnv } from '../env'
import { EmailError, type EmailTransport } from './message'

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: object,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
    body: JSON.stringify(body),
    redirect: 'manual',
    signal,
  })
  // Il corpo dell'errore può contenere l'indirizzo: si scarta, basta il codice
  await response.body?.cancel()
  if (!response.ok) throw new EmailError(`http_${response.status}`)
}

/** Scrive l'email nel terminale. Solo sviluppo: fuori dal locale server/utils/env.ts lo rifiuta. */
export const consoleTransport = (): EmailTransport => ({
  send(message, sender) {
    // eslint-disable-next-line no-console -- non è un log: mostra l'email a chi sviluppa, solo in locale
    console.warn(
      [
        '--- Email (non inviata, EMAIL_PROVIDER=console) ---',
        `Da: ${sender.name} <${sender.address}>`,
        `A: ${message.to}`,
        ...(message.replyTo ? [`Rispondi a: ${message.replyTo}`] : []),
        `Oggetto: ${message.subject}`,
        '',
        message.text,
        '---',
      ].join('\n'),
    )
    return Promise.resolve()
  },
})

/** Mailpit, la casella di prova locale: https://mailpit.axllent.org/docs/api-v1/ */
export const mailpitTransport = (baseUrl: string): EmailTransport => ({
  send: (message, sender, signal) =>
    postJson(
      `${baseUrl}/api/v1/send`,
      {},
      {
        From: { Name: sender.name, Email: sender.address },
        To: [{ Email: message.to }],
        ...(message.replyTo && { ReplyTo: [{ Email: message.replyTo }] }),
        Subject: message.subject,
        HTML: message.html,
        Text: message.text,
        Tags: [message.tag],
      },
      signal,
    ),
})

/** Brevo, email transazionali: https://developers.brevo.com/reference/send-transac-email */
export const brevoTransport = (
  apiKey: string,
  baseUrl = 'https://api.brevo.com',
): EmailTransport => ({
  send: (message, sender, signal) =>
    postJson(
      `${baseUrl}/v3/smtp/email`,
      { 'api-key': apiKey },
      {
        sender: { name: sender.name, email: sender.address },
        to: [{ email: message.to }],
        ...(message.replyTo && { replyTo: { email: message.replyTo } }),
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
        tags: [message.tag],
      },
      signal,
    ),
})

export function selectTransport(env: RuntimeEnv): EmailTransport {
  switch (env.EMAIL_PROVIDER) {
    case 'console':
      return consoleTransport()
    case 'mailpit':
      return mailpitTransport(env.MAILPIT_URL)
    case 'brevo':
      // env.ts garantisce la chiave e ammette l'indirizzo di prova solo in sviluppo
      return brevoTransport(env.BREVO_API_KEY ?? '', env.TEST_BREVO_URL)
  }
}
