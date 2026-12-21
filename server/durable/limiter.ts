/**
 * Durable Object delle quote: un oggetto per ogni soggetto (un IP, un indirizzo email, il tetto
 * globale…), con SQLite. Un oggetto elabora una richiesta alla volta, quindi i contatori sono
 * esatti anche con richieste contemporanee da tutto il mondo.
 */
import { DurableObject } from 'cloudflare:workers'
import {
  QuotaEngine,
  type LockoutRule,
  type LockResult,
  type QuotaResult,
  type QuotaWindow,
} from '../utils/abuse/quota-engine'

/** Distanza minima tra due pulizie, per non consumare scritture inutili */
const MIN_ALARM_DELAY_MS = 60_000

export class Limiter extends DurableObject<Env> {
  #engine: QuotaEngine | null = null

  /** Le tabelle si creano alla prima richiesta, e di nuovo dopo una pulizia completa. */
  get #quotas(): QuotaEngine {
    this.#engine ??= new QuotaEngine({
      query: (sql, ...params) => this.ctx.storage.sql.exec(sql, ...params).toArray(),
    })
    return this.#engine
  }

  async consume(bucket: string, windows: QuotaWindow[], now: number): Promise<QuotaResult> {
    const result = this.#quotas.consume(bucket, windows, now)
    if (result.allowed) await this.#scheduleCleanup()
    return result
  }

  peek(bucket: string, windows: QuotaWindow[], now: number): QuotaResult {
    return this.#quotas.peek(bucket, windows, now)
  }

  async claimOnce(id: string, ttlSeconds: number, now: number): Promise<boolean> {
    const claimed = this.#quotas.claimOnce(id, ttlSeconds, now)
    if (claimed) await this.#scheduleCleanup()
    return claimed
  }

  async recordFailure(bucket: string, rule: LockoutRule, now: number): Promise<LockResult> {
    const result = this.#quotas.recordFailure(bucket, rule, now)
    await this.#scheduleCleanup()
    return result
  }

  lockStatus(bucket: string, rule: LockoutRule, now: number): LockResult {
    return this.#quotas.lockStatus(bucket, rule, now)
  }

  reset(bucket: string): void {
    this.#quotas.reset(bucket)
  }

  /** Pulizia: alla scadenza i dati spariscono anche se nessuno torna più. */
  override async alarm(): Promise<void> {
    const next = this.#quotas.purge(Date.now())
    if (next !== null) {
      await this.ctx.storage.setAlarm(Math.max(next, Date.now() + MIN_ALARM_DELAY_MS))
      return
    }
    // Vuoto: si cancella tutto, così l'oggetto non occupa più spazio
    this.#engine = null
    await this.ctx.storage.deleteAll()
  }

  async #scheduleCleanup(): Promise<void> {
    const next = this.#quotas.nextExpiry()
    if (next === null) return
    const wanted = Math.max(next, Date.now() + MIN_ALARM_DELAY_MS)
    const current = await this.ctx.storage.getAlarm()
    if (current === null || current > wanted) await this.ctx.storage.setAlarm(wanted)
  }
}
