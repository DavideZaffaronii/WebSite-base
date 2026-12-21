/** Invio del form di contatto nei test unitari: challenge vera, provider email e DNS finti. */
import type { Challenge } from 'altcha-lib/types'
import type { EventHandler } from 'h3'
import { vi } from 'vitest'
import challengeHandler from '../../server/api/challenge.post.ts'
import { solveAltcha } from './altcha.ts'
import { createTestEnv, serve } from './worker.ts'

export const CONTACT = {
  name: 'Anna Verdi',
  email: 'anna@posta.test',
  message: 'Buongiorno, vorrei un preventivo.',
}

export interface SentEmail {
  From: { Name: string; Email: string }
  To: { Email: string }[]
  ReplyTo?: { Email: string }[]
  Subject: string
  HTML: string
  Text: string
}

/** Sostituisce `fetch`: registra le email inviate a Mailpit e risponde alle domande DNS. */
export function fakeNetwork() {
  const network = {
    sent: [] as SentEmail[],
    dnsQueries: [] as string[],
    mailStatus: 200,
    dns: { Status: 0, Answer: [{ type: 15, data: '10 mail.posta.test.' }] } as object,
  }
  const impl = (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.pathname === '/dns-query') {
      network.dnsQueries.push(url.href)
      return Promise.resolve(Response.json(network.dns))
    }
    if (url.pathname !== '/api/v1/send') throw new Error(`Richiesta inattesa: ${url}`)
    if (network.mailStatus === 200) network.sent.push(JSON.parse(String(init?.body)) as SentEmail)
    return Promise.resolve(Response.json({}, { status: network.mailStatus }))
  }
  vi.stubGlobal('fetch', vi.fn(impl))
  return network
}

interface SubmitOptions {
  contact?: Record<string, unknown>
  /** Sostituiscono i campi dell'involucro (altcha, formToken, referral, locale…) */
  envelope?: Record<string, unknown>
  ip?: string
  headers?: Record<string, string>
  /** Orologio al momento dell'invio, rispetto alla challenge */
  offsetMs?: number
}

export function contactClient(handler: EventHandler, overrides: Record<string, unknown> = {}) {
  const env = createTestEnv(overrides)
  const challenge = serve(challengeHandler, env)
  const contact = serve(handler, env)
  let nextIp = 1

  /** Un IP diverso a ogni chiamata, così le quote per IP non si sommano tra un test e l'altro. */
  const freshIp = () => `198.51.100.${nextIp++}`

  /** `offsetMs`: orologio al momento della challenge. */
  async function prepare(offsetMs = 0) {
    const { body } = await challenge.post({
      ip: freshIp(),
      headers: { 'x-test-clock-offset': String(offsetMs) },
      body: { purpose: 'contact' },
    })
    const { challenge: puzzle, formToken } = body as { challenge: Challenge; formToken: string }
    return { altcha: await solveAltcha(puzzle), formToken }
  }

  async function submit({
    contact: fields = {},
    envelope = {},
    ip = freshIp(),
    headers = {},
    offsetMs = 5000,
  }: SubmitOptions = {}) {
    const proof = 'altcha' in envelope && 'formToken' in envelope ? {} : await prepare()
    const reply = await contact.post({
      ip,
      headers: { 'x-test-clock-offset': String(offsetMs), ...headers },
      body: {
        ...proof,
        referral: '',
        locale: 'it',
        ...envelope,
        contact: { ...CONTACT, ...fields },
      },
    })
    await contact.settle()
    return reply
  }

  return { prepare, submit }
}
