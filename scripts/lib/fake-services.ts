/**
 * Finti servizi esterni per i test e2e: resolver DNS e API di Brevo. I test non toccano Internet.
 * Sotto `/__test` si leggono le email ricevute e si simulano i guasti. Quelli del progetto si
 * aggiungono in test/e2e/project-setup.ts.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { E2eSetup } from './e2e-setup.ts'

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

async function readText(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}
const readJson = async <T>(request: IncomingMessage) => JSON.parse(await readText(request)) as T

export function startFakeServices(
  port: number,
  fakeService?: E2eSetup['fakeService'],
): Promise<Server> {
  let mode: BrevoMode = 'ok'
  let emails: BrevoEmail[] = []
  /** Richieste di invio arrivate, comprese quelle a cui si risponde con un guasto */
  let attempts = 0

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const reply = (status: number, body: unknown, extra: Record<string, string> = {}) => {
      response.writeHead(status, { 'Content-Type': 'application/json', ...extra })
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
        default: {
          const { method = 'GET', headers } = request
          const custom = await fakeService?.({
            method,
            url,
            headers,
            body: await readText(request),
          })
          if (!custom) return reply(404, {})
          if (typeof custom.body !== 'string')
            return reply(custom.status, custom.body, custom.headers)
          response.writeHead(custom.status, custom.headers)
          return response.end(custom.body)
        }
      }
    }
    handle().catch(() => reply(400, {}))
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve(server))
  })
}
