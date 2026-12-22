import { beforeAll, describe, expect, it } from 'vitest'
import {
  issueChallenge,
  selectLevel,
  verifyAltchaPayload,
} from '../../../server/utils/abuse/altcha.ts'
import { issueFormToken, verifyFormToken } from '../../../server/utils/abuse/form-token.ts'
import { limitsSchema } from '../../../shared/site/limits-schema.ts'
import { limits as projectLimits } from '../../fixtures/site-example/limits.ts'
import { solveAltcha } from '../../helpers/altcha.ts'

const SECRET = 'segreto-altcha-di-prova'
const limits = limitsSchema.parse(projectLimits)
/** Livello facile: i test non devono aspettare */
const config = { ...limits.altcha, cost: 1000, levels: [{ min: 2, max: 5 }] }
const now = Date.now()

const check = (
  payload: string | undefined,
  overrides: { purpose?: string; at?: number; secret?: string } = {},
) =>
  verifyAltchaPayload(
    payload,
    overrides.secret ?? SECRET,
    overrides.purpose ?? 'contact',
    overrides.at ?? now,
  )

interface Payload {
  challenge: { parameters: Record<string, unknown>; signature: string }
  solution: Record<string, unknown>
}
/** Modifica la soluzione come farebbe un bot. */
function tamper(payload: string, change: (payload: Payload) => void): string {
  const decoded = JSON.parse(atob(payload)) as Payload
  change(decoded)
  return btoa(JSON.stringify(decoded))
}

describe('ALTCHA', () => {
  let payload: string
  beforeAll(async () => {
    payload = await solveAltcha(await issueChallenge(SECRET, 'contact', 0, config, now))
  })

  it('accetta una soluzione corretta e ne indica la scadenza', async () => {
    expect(await check(payload)).toMatchObject({ valid: true, remainingSeconds: 600 })
  })

  it('rifiuta una soluzione mancante, illeggibile o firmata con un’altra chiave', async () => {
    expect(await check(undefined)).toEqual({ valid: false, reason: 'missing' })
    for (const broken of ['x', btoa('{}'), btoa('null'), btoa('{"challenge":null}')]) {
      expect(await check(broken)).toEqual({ valid: false, reason: 'malformed' })
    }
    expect(await check(payload, { secret: 'altro' })).toMatchObject({ valid: false })
  })

  it('non vale per un altro endpoint, nemmeno modificandola', async () => {
    expect(await check(payload, { purpose: 'register' })).toEqual({
      valid: false,
      reason: 'purpose',
    })
    const forged = tamper(payload, ({ challenge }) => {
      challenge.parameters.data = { purpose: 'register' }
    })
    expect(await check(forged, { purpose: 'register' })).toEqual({
      valid: false,
      reason: 'signature',
    })
  })

  it('scade, e la scadenza non si può spostare', async () => {
    expect(await check(payload, { at: now + 601_000 })).toEqual({ valid: false, reason: 'expired' })
    const extended = tamper(payload, ({ challenge }) => {
      challenge.parameters.expiresAt = Math.floor(now / 1000) + 9999
    })
    expect(await check(extended)).toEqual({ valid: false, reason: 'signature' })
  })

  it('rifiuta un calcolo non svolto', async () => {
    const lazy = tamper(payload, ({ solution }) => {
      solution.derivedKey = '0'.repeat(64)
    })
    expect(await check(lazy)).toMatchObject({ valid: false })
  })

  it('modificare la soluzione non cambia il nonce, quindi non aggira il monouso', async () => {
    const altered = tamper(payload, ({ solution }) => {
      solution.counter = 1
      solution.time = 123
    })
    const [original, copy] = [await check(payload), await check(altered)]
    if (copy.valid && original.valid) expect(copy.nonce).toBe(original.nonce)
    else expect(copy.valid).toBe(false)
  })
})

describe('difficoltà adattiva', () => {
  const level = (perIp: number, perPurpose = 0) => selectLevel({ perIp, perPurpose }, limits.altcha)

  it('sale con le richieste dell’IP o di tutti, fino al tetto massimo', () => {
    expect([level(5), level(6), level(15), level(16), level(10_000)]).toEqual([0, 1, 1, 2, 2])
    expect([level(0, 60), level(0, 61), level(0, 301)]).toEqual([0, 1, 2])
  })
})

describe('token del form', () => {
  const form = limits.form
  const NONCE = 'a'.repeat(32)
  const verify = (token: string | undefined, at: number, purpose = 'contact', nonce = NONCE) =>
    verifyFormToken(token, SECRET, purpose, nonce, form, at)

  it('rifiuta gli invii troppo veloci e i token scaduti', async () => {
    const token = await issueFormToken(SECRET, 'contact', NONCE, now)
    expect(await verify(token, now + form.minSeconds * 1000 - 1)).toMatchObject({
      reason: 'too_fast',
    })
    expect(await verify(token, now + form.minSeconds * 1000)).toEqual({ valid: true })
    expect(await verify(token, now + form.tokenTtlSeconds * 1000)).toEqual({ valid: true })
    expect(await verify(token, now + form.tokenTtlSeconds * 1000 + 1)).toMatchObject({
      reason: 'expired',
    })
  })

  it('rifiuta un token mancante, di un altro form o con l’ora modificata', async () => {
    const token = await issueFormToken(SECRET, 'contact', NONCE, now)
    const [, signature] = token.split('.')
    expect(await verify(undefined, now)).toMatchObject({ reason: 'missing' })
    expect(await verify(token, now + 5000, 'register')).toMatchObject({ reason: 'signature' })
    expect(await verify(`${now - 60_000}.${signature}`, now)).toMatchObject({ reason: 'signature' })
    expect(await verify('x', now)).toMatchObject({ reason: 'signature' })
  })

  it('vale solo con la challenge con cui è stato creato', async () => {
    const token = await issueFormToken(SECRET, 'contact', NONCE, now)
    const other = 'b'.repeat(32)
    expect(await verify(token, now + 5000, 'contact', other)).toMatchObject({ reason: 'signature' })
    expect(await verify(token, now + 5000, 'contact', '')).toMatchObject({ reason: 'signature' })
  })
})
