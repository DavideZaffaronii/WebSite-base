import type { ApiErrorBody, ApiErrorCode } from '../../../shared/api-errors'

/** Come rispondere a una richiesta bloccata. `fake_success`: il bot crede di essere riuscito. */
export type RejectionResponse = ApiErrorCode | 'fake_success'

const STATUS: Record<ApiErrorCode, number> = { invalid: 400, rate_limited: 429, unavailable: 503 }
/** Attesa suggerita quando un servizio interno non risponde */
export const UNAVAILABLE_RETRY_SECONDS = 60

/**
 * Richiesta bloccata. `reason` distingue quale controllo è scattato e finisce solo nei log;
 * al client arriva la risposta generica indicata da `response`.
 */
export class AbuseRejection extends Error {
  override name = 'AbuseRejection'
  readonly reason: string
  readonly response: RejectionResponse
  readonly retryAfter: number | undefined

  constructor(reason: string, response: RejectionResponse, retryAfter?: number) {
    super(reason)
    this.reason = reason
    this.response = response
    this.retryAfter = retryAfter
  }
}

export interface ErrorReply {
  status: number
  headers: Record<string, string>
  body: ApiErrorBody
}

/** Risposta d'errore uguale per tutti gli endpoint. */
export function errorReply(error: ApiErrorCode, retryAfter?: number, status = STATUS[error]) {
  const seconds = retryAfter ?? (error === 'unavailable' ? UNAVAILABLE_RETRY_SECONDS : undefined)
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' }
  if (seconds !== undefined) headers['Retry-After'] = String(seconds)
  return { status, headers, body: { error } } satisfies ErrorReply
}
