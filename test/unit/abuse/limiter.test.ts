import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Limiter } from '../../../server/durable/limiter.ts'

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    ctx: unknown
    constructor(ctx: unknown) {
      this.ctx = ctx
    }
  },
}))

const MINUTE = 60_000
const DAY = 86_400_000
const START = Date.UTC(2026, 11, 21, 12)
const windows = [{ limit: 3, seconds: 600 }]

/** Archivio di un Durable Object: SQLite vero, sveglia finta. */
function fakeStorage() {
  let database = new DatabaseSync(':memory:')
  const state = { alarm: null as number | null, alarmWrites: 0, deletions: 0 }
  const storage = {
    sql: {
      exec: (sql: string, ...params: (string | number)[]) => {
        const rows = database.prepare(sql).all(...params)
        return { toArray: () => rows }
      },
    },
    getAlarm: () => Promise.resolve(state.alarm),
    setAlarm: (at: number) => {
      state.alarm = at
      state.alarmWrites++
      return Promise.resolve()
    },
    deleteAll: () => {
      database = new DatabaseSync(':memory:')
      state.deletions++
      return Promise.resolve()
    },
  }
  const tables = () =>
    database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(({ name }) => String(name))
  const countRows = (table: string) =>
    Number(database.prepare(`SELECT count(*) AS total FROM "${table}"`).get()?.total)
  const rows = () => tables().reduce((total, table) => total + countRows(table), 0)
  return { storage, state, rows, tables }
}

function createLimiter() {
  const fake = fakeStorage()
  const limiter = new Limiter({ storage: fake.storage } as never, {} as never)
  /** Come Cloudflare: quando arriva l'ora la sveglia si azzera, poi parte `alarm()`. */
  async function ring() {
    vi.setSystemTime(fake.state.alarm!)
    fake.state.alarm = null
    await limiter.alarm()
  }
  return { ...fake, limiter, ring }
}

describe('pulizia dei contatori', () => {
  beforeEach(() => void vi.useFakeTimers({ now: START, toFake: ['Date'] }))
  afterEach(() => void vi.useRealTimers())

  it('alla scadenza cancella tutto, anche se nessuno torna più', async () => {
    const { limiter, ring, state, rows, tables } = createLimiter()
    await limiter.consume('q', windows, START)
    expect(rows()).toBe(1)
    expect(state.alarm).toBe(START + 10 * MINUTE)

    await ring()
    expect(state).toMatchObject({ alarm: null, deletions: 1 })
    expect(tables()).toEqual([])
  })

  it('nessun dato resta oltre 24 ore dall’ultima richiesta', async () => {
    const { limiter, ring, state, rows } = createLimiter()
    const daily = [{ limit: 10, seconds: DAY / 1000 }]
    await limiter.consume('giorno', daily, START)
    await limiter.claimOnce('soluzione', 600, START)
    await limiter.recordFailure(
      'accesso',
      { maxFailures: 3, windowSeconds: 900, blockSeconds: 900 },
      START,
    )
    let rings = 0
    while (state.alarm !== null && rings++ < 10) await ring()
    expect(state.deletions).toBe(1)
    expect(rows()).toBe(0)
    expect(Date.now() - START).toBeLessThanOrEqual(DAY)
  })

  it('una scadenza più vicina anticipa la sveglia già programmata', async () => {
    const { limiter, state } = createLimiter()
    await limiter.consume('giorno', [{ limit: 10, seconds: DAY / 1000 }], START)
    expect(state.alarm).toBe(START + DAY)
    // La soluzione usata scade fra 10 minuti: non deve restare fino alla sveglia del giorno dopo
    await limiter.claimOnce('soluzione', 600, START)
    expect(state.alarm).toBe(START + 10 * MINUTE)
  })

  it('se resta qualcosa cancella solo ciò che è scaduto e si riprogramma', async () => {
    const { limiter, ring, state, rows } = createLimiter()
    await limiter.consume('q', windows, START)
    vi.setSystemTime(START + 5 * MINUTE)
    await limiter.consume('q', windows, START + 5 * MINUTE)
    // La sveglia resta alla prima scadenza, senza scritture in più
    expect(state).toMatchObject({ alarm: START + 10 * MINUTE, alarmWrites: 1 })

    await ring()
    expect(rows()).toBe(1)
    expect(state).toMatchObject({ alarm: START + 15 * MINUTE, deletions: 0 })
  })

  it('dopo una pulizia completa ricomincia a contare da zero', async () => {
    const { limiter, ring } = createLimiter()
    for (let index = 0; index < 3; index++) await limiter.consume('q', windows, START)
    expect(await limiter.consume('q', windows, START)).toMatchObject({ allowed: false })
    await ring()
    expect(await limiter.consume('q', windows, Date.now())).toMatchObject({
      allowed: true,
      used: 1,
    })
  })
})
