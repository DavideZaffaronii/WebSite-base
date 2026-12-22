/**
 * Token del form: dice quando la pagina è stata aperta, per scartare gli invii troppo veloci. Arriva
 * insieme alla challenge ALTCHA e non è scritto nell'HTML, quindi funziona anche con le pagine
 * prerenderizzate. Non contiene dati della persona e non serve a riconoscerla.
 *
 * È firmato insieme al `nonce` della sua challenge: vale solo con quella, quindi una volta sola.
 * Altrimenti basterebbe conservarne uno per superare il tempo minimo in tutti gli invii successivi.
 */
import type { Limits } from '../../../shared/site/limits-schema'
import { hmac, verifyHmac } from './hmac'

/** `issuedAt` non contiene punti: il testo firmato si legge in un modo solo */
const signedText = (issuedAt: string, nonce: string) => `${issuedAt}.${nonce}`

export async function issueFormToken(secret: string, purpose: string, nonce: string, now: number) {
  const issuedAt = String(now)
  const signature = await hmac(secret, `form-token:${purpose}`, signedText(issuedAt, nonce))
  return `${issuedAt}.${signature}`
}

export type FormTokenResult =
  { valid: true } | { valid: false; reason: 'missing' | 'signature' | 'too_fast' | 'expired' }

/** `nonce`: quello della soluzione ALTCHA arrivata con il token, già verificata. */
export async function verifyFormToken(
  token: string | undefined,
  secret: string,
  purpose: string,
  nonce: string,
  { minSeconds, tokenTtlSeconds }: Limits['form'],
  now: number,
): Promise<FormTokenResult> {
  if (!token) return { valid: false, reason: 'missing' }
  const [issuedAt = '', signature = ''] = token.split('.')
  const text = signedText(issuedAt, nonce)
  if (!(await verifyHmac(secret, `form-token:${purpose}`, text, signature))) {
    return { valid: false, reason: 'signature' }
  }
  const elapsed = now - Number(issuedAt)
  if (elapsed < minSeconds * 1000) return { valid: false, reason: 'too_fast' }
  if (elapsed > tokenTtlSeconds * 1000) return { valid: false, reason: 'expired' }
  return { valid: true }
}
