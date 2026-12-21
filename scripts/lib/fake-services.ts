/**
 * Finti servizi esterni per i test e2e: resolver DNS e API di Brevo. I test non toccano Internet.
 * Sotto `/__test` si leggono le email ricevute e si simulano i guasti.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http'

/** Come risponde il finto Brevo: accetta, rifiuta con errore 500 oppure non risponde mai */
export type BrevoMode = 'ok' | 'error' | 'hang'

export interface BrevoEmail {
  sender: { name: string; email: string }
  to: { email: string }[]
  replyTo?: { email: string }
  subject: string
  htmlContent: string
  textContent: string
  tags: string[]
}

const MX_RECORD = 15

/** Domini con un comportamento particolare; tutti gli altri ricevono email. */
function dnsAnswer(domain: string) {
  if (domain === 'senza-posta.test') return { Status: 0, Answer: [] }
  if (domain === 'mx-nullo.test') return { Status: 0, Answer: [{ type: MX_RECORD, data: '0 .' }] }
  if (domain === 'inesistente.test') return { Status: 3 }
  return { Status: 0, Answer: [{ type: MX_RECORD, data: `10 mail.${domain}.` }] }
}

async function readJson<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T
}

export function startFakeServices(port: number): Promise<Server> {
  let mode: BrevoMode = 'ok'
  let emails: BrevoEmail[] = []
  /** Richieste di invio arrivate, comprese quelle a cui si risponde con un guasto */
  let attempts = 0

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const reply = (status: number, body: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(body))
    }
    const handle = async () => {
      switch (`${request.method} ${url.pathname}`) {
        case 'GET /dns-query':
          return reply(200, dnsAnswer(url.searchParams.get('name') ?? ''))
        case 'POST /v3/smtp/email': {
          const email = await readJson<BrevoEmail>(request)
          attempts++
          if (mode === 'hang') return
          if (mode === 'error') return reply(500, { code: 'internal', message: email.to[0]?.email })
          emails.push(email)
          return reply(201, { messageId: `<${emails.length}@finto.test>` })
        }
        case 'GET /__test/emails':
          return reply(200, emails)
        case 'GET /__test/attempts':
          return reply(200, attempts)
        case 'PUT /__test/reset':
          mode = (await readJson<{ mode: BrevoMode }>(request)).mode
          emails = []
          attempts = 0
          return reply(200, {})
        default:
          return reply(404, {})
      }
    }
    handle().catch(() => reply(400, {}))
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve(server))
  })
}
