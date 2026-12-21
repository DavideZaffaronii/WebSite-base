/**
 * Motore delle quote: contatori a finestra scorrevole, chiavi monouso e blocchi temporanei su
 * SQLite. Non conosce Cloudflare: lo usano sia il Durable Object `Limiter` (produzione, anteprima,
 * yarn preview, e2e) sia l'archivio in memoria di `nuxt dev`.
 *
 * Ogni metodo è sincrono: dentro un Durable Object nessun'altra richiesta può inserirsi tra
 * controllo e scrittura. I tempi sono in millisecondi e li passa chi chiama.
 *
 * Nel database non entrano mai IP o email: il soggetto è già un HMAC (vedi quota-store.ts) e qui
 * restano solo il nome della quota e gli orari.
 */

export interface SqlDriver {
  query: (sql: string, ...params: (string | number)[]) => Record<string, unknown>[]
}

export interface QuotaWindow {
  limit: number
  seconds: number
}

export interface LockoutRule {
  maxFailures: number
  windowSeconds: number
  blockSeconds: number
}

export interface QuotaResult {
  allowed: boolean
  /** Secondi dopo i quali riprovare; 0 se la richiesta è ammessa */
  retryAfter: number
  /** Richieste già contate nella finestra più lunga, compresa questa se ammessa */
  used: number
}

export interface LockResult {
  locked: boolean
  retryAfter: number
  failures: number
}

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS hits (bucket TEXT NOT NULL, at INTEGER NOT NULL, expires INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS hits_by_bucket ON hits (bucket, at)',
  'CREATE TABLE IF NOT EXISTS claims (id TEXT PRIMARY KEY, expires INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS locks (bucket TEXT PRIMARY KEY, expires INTEGER NOT NULL)',
]
const TABLES = ['hits', 'claims', 'locks']

const secondsUntil = (target: number, now: number) => Math.max(1, Math.ceil((target - now) / 1000))

export class QuotaEngine {
  readonly #sql: SqlDriver

  constructor(sql: SqlDriver) {
    this.#sql = sql
    this.createTables()
  }

  createTables(): void {
    for (const statement of SCHEMA) this.#sql.query(statement)
  }

  /**
   * Conta una richiesta se tutte le finestre lo permettono. Una richiesta rifiutata non viene
   * contata: chi aspetta il tempo indicato può sempre riprovare.
   */
  consume(bucket: string, windows: readonly QuotaWindow[], now: number): QuotaResult {
    const status = this.peek(bucket, windows, now)
    if (!status.allowed) return status
    const longest = Math.max(...windows.map(({ seconds }) => seconds))
    this.#sql.query(
      'INSERT INTO hits (bucket, at, expires) VALUES (?, ?, ?)',
      bucket,
      now,
      now + longest * 1000,
    )
    return { ...status, used: status.used + 1 }
  }

  /** Come `consume`, ma senza contare la richiesta. */
  peek(bucket: string, windows: readonly QuotaWindow[], now: number): QuotaResult {
    this.#sql.query('DELETE FROM hits WHERE bucket = ? AND expires <= ?', bucket, now)
    let retryAfter = 0
    let used = 0
    for (const { limit, seconds } of windows) {
      const start = now - seconds * 1000
      const count = this.#count(bucket, start)
      used = Math.max(used, count)
      if (count < limit) continue
      // Si libera un posto quando esce dalla finestra la richiesta numero `limit` dalla più recente
      const [blocking] = this.#sql.query(
        'SELECT at FROM hits WHERE bucket = ? AND at > ? ORDER BY at DESC LIMIT 1 OFFSET ?',
        bucket,
        start,
        limit - 1,
      )
      retryAfter = Math.max(
        retryAfter,
        secondsUntil(Number(blocking?.at ?? now) + seconds * 1000, now),
      )
    }
    return { allowed: retryAfter === 0, retryAfter, used }
  }

  /** Vero solo per la prima chiamata con questo id entro la scadenza (protezione da replay). */
  claimOnce(id: string, ttlSeconds: number, now: number): boolean {
    this.#sql.query('DELETE FROM claims WHERE expires <= ?', now)
    const inserted = this.#sql.query(
      'INSERT INTO claims (id, expires) VALUES (?, ?) ON CONFLICT (id) DO NOTHING RETURNING id',
      id,
      now + ttlSeconds * 1000,
    )
    return inserted.length === 1
  }

  /** Registra un fallimento; al raggiungimento del massimo attiva il blocco temporaneo. */
  recordFailure(bucket: string, rule: LockoutRule, now: number): LockResult {
    const current = this.lockStatus(bucket, rule, now)
    if (current.locked) return current
    this.#sql.query(
      'INSERT INTO hits (bucket, at, expires) VALUES (?, ?, ?)',
      bucket,
      now,
      now + rule.windowSeconds * 1000,
    )
    const failures = current.failures + 1
    if (failures < rule.maxFailures) return { locked: false, retryAfter: 0, failures }
    this.#sql.query(
      'INSERT INTO locks (bucket, expires) VALUES (?, ?) ON CONFLICT (bucket) DO UPDATE SET expires = excluded.expires',
      bucket,
      now + rule.blockSeconds * 1000,
    )
    // Finito il blocco si riparte da zero
    this.#sql.query('DELETE FROM hits WHERE bucket = ?', bucket)
    return { locked: true, retryAfter: rule.blockSeconds, failures }
  }

  lockStatus(bucket: string, rule: LockoutRule, now: number): LockResult {
    const [lock] = this.#sql.query(
      'SELECT expires FROM locks WHERE bucket = ? AND expires > ?',
      bucket,
      now,
    )
    if (lock) {
      return {
        locked: true,
        retryAfter: secondsUntil(Number(lock.expires), now),
        failures: rule.maxFailures,
      }
    }
    const failures = this.#count(bucket, now - rule.windowSeconds * 1000)
    return { locked: false, retryAfter: 0, failures }
  }

  /** Azzera contatore e blocco, es. dopo un login riuscito. */
  reset(bucket: string): void {
    this.#sql.query('DELETE FROM hits WHERE bucket = ?', bucket)
    this.#sql.query('DELETE FROM locks WHERE bucket = ?', bucket)
  }

  /** Elimina i dati scaduti e dice quando scade il prossimo; null se non resta nulla. */
  purge(now: number): number | null {
    for (const table of TABLES) this.#sql.query(`DELETE FROM ${table} WHERE expires <= ?`, now)
    return this.nextExpiry()
  }

  nextExpiry(): number | null {
    const union = TABLES.map((table) => `SELECT expires FROM ${table}`).join(' UNION ALL ')
    const [row] = this.#sql.query(`SELECT MIN(expires) AS expires FROM (${union})`)
    return typeof row?.expires === 'number' ? row.expires : null
  }

  #count(bucket: string, after: number): number {
    const [row] = this.#sql.query(
      'SELECT COUNT(*) AS total FROM hits WHERE bucket = ? AND at > ?',
      bucket,
      after,
    )
    return Number(row?.total ?? 0)
  }
}
