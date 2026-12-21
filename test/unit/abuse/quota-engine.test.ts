import { beforeEach, describe, expect, it } from 'vitest'
import { QuotaEngine } from '../../../server/utils/abuse/quota-engine.ts'
import { limits } from '../../../site/limits.ts'
import { memoryDriver } from '../../helpers/sqlite.ts'

const START = Date.UTC(2026, 11, 21, 12, 0, 0)
const SECOND = 1000
const DAY = 86_400

let engine: QuotaEngine
beforeEach(() => {
  engine = new QuotaEngine(memoryDriver())
})

describe('ogni quota di site/limits.ts', () => {
  const cases = Object.entries(limits.quotas).flatMap(([name, { windows }]) =>
    windows.map((window) => ({ name, windows: [window], ...window })),
  )

  it.each(cases)('$name: $limit ogni $seconds s, poi si azzera', ({ windows, limit, seconds }) => {
    for (let used = 1; used <= limit; used++) {
      expect(engine.consume('q', windows, START)).toEqual({ allowed: true, retryAfter: 0, used })
    }
    const denied = { allowed: false, retryAfter: seconds, used: limit }
    expect(engine.consume('q', windows, START)).toEqual(denied)
    expect(engine.consume('q', windows, START + seconds * SECOND - 1).allowed).toBe(false)
    expect(engine.consume('q', windows, START + seconds * SECOND).allowed).toBe(true)
  })
})

describe('finestre scorrevoli', () => {
  const windows = [{ limit: 2, seconds: 60 }]

  it('libera un posto alla volta, non tutti insieme', () => {
    engine.consume('q', windows, START)
    engine.consume('q', windows, START + 30 * SECOND)
    expect(engine.consume('q', windows, START + 40 * SECOND)).toMatchObject({
      allowed: false,
      retryAfter: 20,
    })
    expect(engine.consume('q', windows, START + 60 * SECOND).allowed).toBe(true)
    expect(engine.consume('q', windows, START + 61 * SECOND)).toMatchObject({
      allowed: false,
      retryAfter: 29,
    })
  })

  it('una richiesta rifiutata non allunga l’attesa', () => {
    engine.consume('q', windows, START)
    engine.consume('q', windows, START)
    for (let second = 1; second < 60; second++) {
      expect(engine.consume('q', windows, START + second * SECOND).allowed).toBe(false)
    }
    expect(engine.consume('q', windows, START + 60 * SECOND).allowed).toBe(true)
  })

  it('con più finestre vale la più restrittiva', () => {
    const both = [
      { limit: 2, seconds: 60 },
      { limit: 3, seconds: 3600 },
    ]
    engine.consume('q', both, START)
    engine.consume('q', both, START)
    expect(engine.consume('q', both, START)).toMatchObject({ allowed: false, retryAfter: 60 })
    expect(engine.consume('q', both, START + 60 * SECOND).allowed).toBe(true)
    expect(engine.consume('q', both, START + 120 * SECOND)).toMatchObject({
      allowed: false,
      retryAfter: 3480,
    })
  })

  it('una finestra a cavallo della mezzanotte UTC non si azzera al cambio di data', () => {
    const beforeMidnight = Date.UTC(2026, 11, 21, 23, 59, 50)
    const afterMidnight = Date.UTC(2026, 11, 22, 0, 0, 10)
    engine.consume('q', windows, beforeMidnight)
    engine.consume('q', windows, beforeMidnight)
    expect(engine.consume('q', windows, afterMidnight).allowed).toBe(false)
  })

  it('peek non conta la richiesta e i contatori sono separati per nome', () => {
    expect(engine.peek('q', windows, START)).toEqual({ allowed: true, retryAfter: 0, used: 0 })
    engine.consume('q', windows, START)
    engine.consume('q', windows, START)
    expect(engine.peek('q', windows, START).allowed).toBe(false)
    expect(engine.peek('altro', windows, START).allowed).toBe(true)
  })

  it('lo stesso contatore con massimi diversi riserva spazio alle classi importanti', () => {
    const low = [{ limit: 2, seconds: DAY }]
    const high = [{ limit: 3, seconds: DAY }]
    engine.consume('email', low, START)
    engine.consume('email', high, START)
    expect(engine.consume('email', low, START).allowed).toBe(false)
    expect(engine.consume('email', high, START).allowed).toBe(true)
    expect(engine.consume('email', high, START).allowed).toBe(false)
  })
})

describe('chiavi monouso', () => {
  it('valgono una volta sola fino alla scadenza', () => {
    expect(engine.claimOnce('a', 600, START)).toBe(true)
    expect(engine.claimOnce('a', 600, START + 599 * SECOND)).toBe(false)
    expect(engine.claimOnce('b', 600, START)).toBe(true)
    expect(engine.claimOnce('a', 600, START + 600 * SECOND)).toBe(true)
  })
})

describe('blocco dopo troppi fallimenti', () => {
  const rule = { maxFailures: 3, windowSeconds: 600, blockSeconds: 900 }

  it('scatta al numero giusto, scade e riparte da zero', () => {
    expect(engine.recordFailure('login', rule, START)).toMatchObject({ locked: false, failures: 1 })
    expect(engine.recordFailure('login', rule, START)).toMatchObject({ locked: false, failures: 2 })
    expect(engine.recordFailure('login', rule, START)).toEqual({
      locked: true,
      retryAfter: 900,
      failures: 3,
    })
    expect(engine.lockStatus('login', rule, START + 899 * SECOND)).toMatchObject({
      locked: true,
      retryAfter: 1,
    })
    expect(engine.lockStatus('login', rule, START + 900 * SECOND)).toEqual({
      locked: false,
      retryAfter: 0,
      failures: 0,
    })
  })

  it('dimentica i fallimenti fuori dalla finestra e dopo un successo', () => {
    engine.recordFailure('login', rule, START)
    engine.recordFailure('login', rule, START)
    expect(engine.recordFailure('login', rule, START + 600 * SECOND).failures).toBe(1)
    engine.reset('login')
    expect(engine.lockStatus('login', rule, START + 600 * SECOND).failures).toBe(0)
  })
})

describe('pulizia', () => {
  it('elimina i dati alla scadenza e indica la prossima', () => {
    engine.consume('q', [{ limit: 5, seconds: DAY }], START)
    engine.claimOnce('a', 600, START)
    expect(engine.nextExpiry()).toBe(START + 600 * SECOND)
    expect(engine.purge(START + 600 * SECOND)).toBe(START + DAY * SECOND)
    expect(engine.purge(START + DAY * SECOND)).toBeNull()
  })
})
