/**
 * ALTCHA: prima di inviare, il dispositivo risolve un piccolo calcolo. PBKDF2 con Web Crypto non
 * richiede WebAssembly, quindi la CSP resta stretta. Il contatore scelto dal server ("modo
 * deterministico") fissa la difficoltà senza aumentare il lavoro del Worker.
 */
import { createChallenge, randomInt, verifySolution } from 'altcha-lib'
import { deriveKey } from 'altcha-lib/algorithms/web/pbkdf2'
import type { Challenge } from 'altcha-lib/types'
import { z } from 'zod'
import type { Limits } from '../../../shared/site/limits-schema'
import { hmac } from './hmac'

const ALGORITHM = 'PBKDF2/SHA-256'

/** Due chiavi distinte ricavate dallo stesso segreto: una per la challenge, una per la soluzione. */
async function deriveSecrets(secret: string) {
  const [hmacSignatureSecret, hmacKeySignatureSecret] = await Promise.all([
    hmac(secret, 'altcha', 'challenge'),
    hmac(secret, 'altcha', 'solution'),
  ])
  return { hmacSignatureSecret, hmacKeySignatureSecret }
}

/** Livello di difficoltà: sale di uno per ogni soglia superata, fino all'ultimo disponibile. */
export function selectLevel(
  counts: { perIp: number; perPurpose: number },
  { levels, escalation }: Limits['altcha'],
): number {
  const exceeded = (count: number, thresholds: number[]) =>
    thresholds.filter((threshold) => count > threshold).length
  const level = Math.max(
    exceeded(counts.perIp, escalation.perIp),
    exceeded(counts.perPurpose, escalation.perPurpose.thresholds),
  )
  return Math.min(level, levels.length - 1)
}

export async function issueChallenge(
  secret: string,
  purpose: string,
  level: number,
  config: Limits['altcha'],
  now: number,
): Promise<Challenge> {
  const range = config.levels[level] ?? config.levels.at(-1)
  if (!range) throw new Error('Nessun livello ALTCHA in site/limits.ts')
  return createChallenge({
    algorithm: ALGORITHM,
    cost: config.cost,
    counter: randomInt(range.max, range.min),
    deriveKey,
    expiresAt: Math.floor(now / 1000) + config.ttlSeconds,
    data: { purpose },
    ...(await deriveSecrets(secret)),
  })
}

const payloadSchema = z.object({
  challenge: z.object({
    parameters: z.looseObject({
      algorithm: z.literal(ALGORITHM),
      nonce: z.string().min(16).max(128),
      salt: z.string().max(128),
      cost: z.int().max(100_000),
      keyLength: z.int().max(64),
      keyPrefix: z.string().max(128),
      expiresAt: z.int(),
      data: z.object({ purpose: z.string() }),
    }),
    signature: z.string(),
  }),
  solution: z.looseObject({ counter: z.int(), derivedKey: z.string().max(256) }),
})

export type AltchaResult =
  | { valid: true; nonce: string; remainingSeconds: number }
  | { valid: false; reason: 'missing' | 'malformed' | 'purpose' | 'expired' | 'signature' }

/**
 * Verifica firma, soluzione, scadenza e scopo. NON basta da sola: chi chiama deve registrare
 * `nonce` come già usato, altrimenti la stessa soluzione varrebbe più volte.
 */
export async function verifyAltchaPayload(
  payload: string | undefined,
  secret: string,
  purpose: string,
  now: number,
): Promise<AltchaResult> {
  if (!payload) return { valid: false, reason: 'missing' }
  let parsed: z.output<typeof payloadSchema>
  try {
    parsed = payloadSchema.parse(JSON.parse(atob(payload)))
  } catch {
    return { valid: false, reason: 'malformed' }
  }
  const { challenge, solution } = parsed
  const { nonce, expiresAt, data } = challenge.parameters
  try {
    const { verified, expired } = await verifySolution({
      challenge,
      solution,
      deriveKey,
      ...(await deriveSecrets(secret)),
    })
    if (expired) return { valid: false, reason: 'expired' }
    if (!verified) return { valid: false, reason: 'signature' }
  } catch {
    return { valid: false, reason: 'malformed' }
  }
  // Da qui in poi i dati sono firmati da noi
  if (data.purpose !== purpose) return { valid: false, reason: 'purpose' }
  const remainingSeconds = Math.ceil(expiresAt - now / 1000)
  if (remainingSeconds <= 0) return { valid: false, reason: 'expired' }
  return { valid: true, nonce, remainingSeconds }
}
