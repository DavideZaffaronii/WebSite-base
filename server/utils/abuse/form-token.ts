/**
 * Token del form: dice quando la pagina è stata aperta, per scartare gli invii troppo veloci. Arriva
 * insieme alla challenge ALTCHA e non è scritto nell'HTML, quindi funziona anche con le pagine
 * prerenderizzate. Non contiene dati della persona e non serve a riconoscerla.
 */
import type { Limits } from '../../../shared/site/limits-schema'
import { hmac, verifyHmac } from './hmac'

export async function issueFormToken(secret: string, purpose: string, now: number) {
  const issuedAt = String(now)
  return `${issuedAt}.${await hmac(secret, `form-token:${purpose}`, issuedAt)}`
}

export type FormTokenResult =
  { valid: true } | { valid: false; reason: 'missing' | 'signature' | 'too_fast' | 'expired' }

export async function verifyFormToken(
  token: string | undefined,
  secret: string,
  purpose: string,
  { minSeconds, tokenTtlSeconds }: Limits['form'],
  now: number,
): Promise<FormTokenResult> {
  if (!token) return { valid: false, reason: 'missing' }
  const [issuedAt = '', signature = ''] = token.split('.')
  if (!(await verifyHmac(secret, `form-token:${purpose}`, issuedAt, signature))) {
    return { valid: false, reason: 'signature' }
  }
  const elapsed = now - Number(issuedAt)
  if (elapsed < minSeconds * 1000) return { valid: false, reason: 'too_fast' }
  if (elapsed > tokenTtlSeconds * 1000) return { valid: false, reason: 'expired' }
  return { valid: true }
}
