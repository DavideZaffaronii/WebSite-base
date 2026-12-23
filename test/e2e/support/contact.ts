/** Invio del form via HTTP, come farebbe uno script: serve a provare i controlli del server. */
import type { APIRequestContext, APIResponse } from '@playwright/test'
import type { Challenge } from 'altcha-lib/types'
import { solveAltcha } from '../../helpers/altcha.ts'
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import { limits } from '../../../site/limits.ts'
import { CLOCK_HEADER, TIME_LIMITS, randomEmail, randomIp } from './fixtures.ts'

/** Poco più del tempo minimo di compilazione, simulato spostando l'orologio tra challenge e invio */
export const TYPING_MS = (limits.form.minSeconds + 2) * 1000

// `type` e non `interface`: si può passare come Record<string, unknown>
export type Proof = { altcha: string; formToken: string }

interface RequestOptions {
  base?: string
  ip?: string
  offsetMs?: number
  headers?: Record<string, string>
}

export const SUCCESS = { ok: true }

const requestHeaders = (base: string, { ip, offsetMs = 0, headers }: RequestOptions) => ({
  Origin: base,
  'Content-Type': 'application/json',
  'CF-Connecting-IP': ip ?? randomIp(),
  [CLOCK_HEADER]: String(offsetMs),
  ...TIME_LIMITS,
  ...headers,
})

export function postJson(
  request: APIRequestContext,
  path: string,
  data: unknown,
  options: RequestOptions = {},
): Promise<APIResponse> {
  const base = options.base ?? localUrl(ports.main)
  return request.post(`${base}${path}`, {
    headers: requestHeaders(base, options),
    data: typeof data === 'string' ? data : JSON.stringify(data),
  })
}

export async function getProof(
  request: APIRequestContext,
  options: RequestOptions = {},
): Promise<Proof> {
  const response = await postJson(request, '/api/challenge', { purpose: 'contact' }, options)
  if (!response.ok()) throw new Error(`Challenge non ottenuta: ${response.status()}`)
  const body = (await response.json()) as { challenge: Challenge; formToken: string }
  return { altcha: await solveAltcha(body.challenge), formToken: body.formToken }
}

interface SubmitOptions extends RequestOptions {
  contact?: Record<string, unknown>
  /** Sostituiscono i campi fuori dal form: altcha, formToken, referral, locale */
  envelope?: Record<string, unknown>
}

/** Chiede una challenge, la risolve e invia. `envelope` con altcha e formToken salta la challenge. */
export async function submitContact(
  request: APIRequestContext,
  { contact, envelope = {}, ...options }: SubmitOptions = {},
): Promise<APIResponse> {
  const offsetMs = options.offsetMs ?? 0
  const hasProof = 'altcha' in envelope && 'formToken' in envelope
  const proof = hasProof ? {} : await getProof(request, { ...options, ip: undefined })
  return postJson(
    request,
    '/api/contact',
    {
      ...proof,
      referral: '',
      locale: 'it',
      ...envelope,
      contact: {
        name: 'Anna Verdi',
        email: randomEmail(),
        message: 'Buongiorno, vorrei un preventivo.',
        ...contact,
      },
    },
    { ...options, offsetMs: offsetMs + TYPING_MS },
  )
}
