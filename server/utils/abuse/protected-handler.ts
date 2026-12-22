import {
  defineEventHandler,
  getRequestURL,
  readRawBody,
  setResponseHeaders,
  setResponseStatus,
  type H3Event,
} from 'h3'
import type { z } from 'zod'
import { limits, site } from '#site-server'
import type { ApiErrorCode } from '../../../shared/api-errors'
import { EnvError, useRuntimeEnv, type RuntimeEnv } from '../env'
import { createAbuseGuard, type AbuseGuard } from './guard'
import { logEvent, splitNames } from './log'
import { QuotaUnavailableError } from './quota-store'
import { AbuseRejection, errorReply } from './rejection'
import { checkRequestHead } from './request-guard'

export interface ProtectedContext {
  event: H3Event
  env: RuntimeEnv
  guard: AbuseGuard
  /** Legge il body JSON e lo controlla con lo schema; se non è valido risponde 400 generico. */
  readJson: <Schema extends z.ZodType>(schema: Schema) => Promise<z.output<Schema>>
  /**
   * Come `readJson`, per gli endpoint che in site/limits.ts dichiarano
   * `application/x-www-form-urlencoded`. I valori sono testo; un campo ripetuto non è valido.
   */
  readForm: <Schema extends z.ZodType>(schema: Schema) => Promise<z.output<Schema>>
}

interface ProtectedHandlerOptions<Result> {
  /** A cosa serve l'endpoint. Per usare ALTCHA deve essere tra `altcha.purposes` in site/limits.ts */
  purpose: string
  handler: (context: ProtectedContext) => Promise<Result>
}

/** Risposta di ogni invio riuscito: il successo finto deve essere identico. */
export const SUCCESS = { ok: true } as const

/** Un invio vero aspetta DNS e provider email: una risposta immediata svelerebbe il successo finto. */
const imitateDelivery = () =>
  new Promise((resolve) => setTimeout(resolve, 300 + Math.random() * 700))

const parseJson = (text: string): unknown => JSON.parse(text)

function parseForm(text: string): unknown {
  const fields = [...new URLSearchParams(text)]
  const body = Object.fromEntries(fields)
  // Con due valori per lo stesso campo, chi controlla e chi usa potrebbero leggerne uno diverso
  if (Object.keys(body).length !== fields.length) throw new Error('Campo ripetuto')
  return body
}

async function readBody<Schema extends z.ZodType>(
  event: H3Event,
  schema: Schema,
  parse: (text: string) => unknown,
) {
  let body: unknown
  try {
    body = parse((await readRawBody(event)) ?? '')
  } catch {
    throw new AbuseRejection('body:format', 'invalid')
  }
  const result = schema.safeParse(body)
  if (result.success) return result.data
  // Solo i nomi dei campi: i messaggi di Zod possono citare ciò che ha scritto la persona
  const fields = [...new Set(result.error.issues.map(({ path }) => String(path[0] ?? 'body')))]
  throw new AbuseRejection(`body:${fields.join(',')}`, 'invalid')
}

/** In produzione questi controlli li fa già server/worker-entry.ts, che in `yarn dev` non esiste. */
function checkHeadInDev(event: H3Event) {
  const result = checkRequestHead(
    { method: event.method, pathname: getRequestURL(event).pathname, headers: event.headers },
    { request: limits.request, site, appEnv: 'development' },
  )
  if (!result.ok) throw new AbuseRejection(`request:${result.reason}`, 'invalid')
}

/**
 * Unico modo per definire un endpoint che modifica dati, invia email o è esposto ai bot. Un test
 * controlla che ogni endpoint non GET di server/ lo usi. Esempio: server/api/contact.post.ts.
 */
export function defineProtectedHandler<Result>({
  purpose,
  handler,
}: ProtectedHandlerOptions<Result>) {
  return defineEventHandler(async (event) => {
    const reply = (error: ApiErrorCode, retryAfter?: number) => {
      const { status, headers, body } = errorReply(error, retryAfter)
      setResponseStatus(event, status)
      setResponseHeaders(event, headers)
      return body
    }

    let guard: AbuseGuard | null = null
    try {
      if (import.meta.dev) checkHeadInDev(event)
      const env = useRuntimeEnv(event)
      guard = await createAbuseGuard(event, purpose)
      return await handler({
        event,
        env,
        guard,
        readJson: (schema) => readBody(event, schema, parseJson),
        readForm: (schema) => readBody(event, schema, parseForm),
      })
    } catch (error) {
      if (error instanceof AbuseRejection) {
        if (guard) await guard.logBlock(error.reason)
        else logEvent({ event: 'abuse_block', reason: error.reason, purpose })
        if (error.response !== 'fake_success') return reply(error.response, error.retryAfter)
        await imitateDelivery()
        return SUCCESS
      }
      if (error instanceof QuotaUnavailableError) {
        logEvent({ event: 'quota_store_error', purpose, detail: error.message })
        return reply('unavailable')
      }
      if (error instanceof EnvError) {
        for (const detail of splitNames(error.variables)) {
          logEvent({ event: 'config_error', purpose, detail })
        }
        return reply('unavailable')
      }
      throw error
    }
  })
}
