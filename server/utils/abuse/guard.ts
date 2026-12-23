/**
 * Punto unico per proteggere un endpoint (guida: docs/ANTI-ABUSO.md). Mette insieme quote, ALTCHA,
 * token del form e blocchi temporanei per una singola richiesta.
 *
 * I metodi `check…`/`consume` restituiscono l'esito, così chi chiama decide come rispondere; quelli
 * `enforce…` interrompono la richiesta con la risposta generica prevista.
 */
import type { H3Event } from 'h3'
import { limits } from '#site-server'
import type { AltchaPurpose, LockoutName, QuotaName } from '../../../modules/site/site-data'
import { resolveAppEnv } from '../app-env'
import { useRuntimeEnv, type RuntimeEnv } from '../env'
import { useWorkerEnv } from '../worker-env'
import { issueChallenge, selectLevel, verifyAltchaPayload, type AltchaResult } from './altcha'
import { clientIpKey } from './client-ip'
import { checkEmailDomain } from './email-domain'
import { issueFormToken, verifyFormToken } from './form-token'
import { hashForLog, logEvent } from './log'
import type { LockResult, QuotaResult, QuotaWindow } from './quota-engine'
import {
  QuotaStore,
  openDurableQuotas,
  subjectName,
  type OpenQuotaObject,
  type Subject,
} from './quota-store'
import { AbuseRejection, type RejectionResponse } from './rejection'
import { readTestHooks, type RequestHooks } from './test-hooks'

/** Le soluzioni ALTCHA già usate si dividono su 16 oggetti, per non averne uno solo sotto carico */
const REPLAY_SHARD_LENGTH = 1

export interface GuardOptions {
  /** A cosa serve l'endpoint, es. "contact": compare nei log e lega le challenge ALTCHA */
  purpose: string
  env: Pick<RuntimeEnv, 'ALTCHA_HMAC_KEY' | 'LOG_HMAC_KEY' | 'TEST_DOH_URL'>
  ipKey: string
  hooks: RequestHooks
  openQuotas: OpenQuotaObject
}

export class AbuseGuard {
  readonly purpose: string
  /** Soggetto da usare per i limiti per IP */
  readonly ip: Subject
  readonly #options: GuardOptions
  readonly #store: QuotaStore
  /** Nonce della soluzione ALTCHA accettata in questa richiesta: a quella è legato il token del form */
  #altchaNonce: string | null = null

  constructor(options: GuardOptions) {
    this.#options = options
    this.purpose = options.purpose
    this.ip = { ip: options.ipKey }
    this.#store = new QuotaStore({
      open: options.openQuotas,
      timeoutMs: this.timeLimit(limits.quotaStore.timeoutMs),
      fault: options.hooks.fault,
    })
  }

  now(): number {
    return this.#options.hooks.now()
  }

  /** Durata massima di un'attesa. Fuori dai test è sempre quella ricevuta (vedi test-hooks.ts). */
  timeLimit(milliseconds: number): number {
    return milliseconds * this.#options.hooks.timeLimitFactor
  }

  // --- Quote ---

  /** Conta una richiesta nella quota indicata e dice se è ammessa. */
  consume(quota: QuotaName, subject: Subject): Promise<QuotaResult> {
    return this.consumeWindows(quota, limits.quotas[quota].windows, subject)
  }

  /** Come `consume`, con finestre passate da chi chiama invece che lette da site/limits.ts. */
  async consumeWindows(
    bucket: string,
    windows: QuotaWindow[],
    subject: Subject,
  ): Promise<QuotaResult> {
    const name = await subjectName(this.#options.env.LOG_HMAC_KEY, subject)
    return this.#store.run(name, (quotas) => quotas.consume(bucket, windows, this.now()))
  }

  /** Conta la richiesta e la interrompe se la quota è esaurita. */
  async enforceQuota(
    quota: QuotaName,
    subject: Subject,
    response: RejectionResponse = 'rate_limited',
  ): Promise<void> {
    const { allowed, retryAfter } = await this.consume(quota, subject)
    if (!allowed) throw new AbuseRejection(`quota:${quota}`, response, retryAfter)
  }

  /** Azzera un contatore di `consumeWindows`. */
  async resetWindows(bucket: string, subject: Subject): Promise<void> {
    const name = await subjectName(this.#options.env.LOG_HMAC_KEY, subject)
    await this.#store.run(name, (quotas) => quotas.reset(bucket))
  }

  /** Vero solo per la prima chiamata con questo id entro la scadenza. */
  async claimOnce(scope: string, id: string, ttlSeconds: number): Promise<boolean> {
    const name = await subjectName(this.#options.env.LOG_HMAC_KEY, { key: scope })
    return this.#store.run(name, (quotas) => quotas.claimOnce(id, ttlSeconds, this.now()))
  }

  // --- Blocchi temporanei dopo troppi fallimenti (`lockouts` in site/limits.ts) ---

  async lockStatus(lockout: LockoutName, subject: Subject): Promise<LockResult> {
    const name = await subjectName(this.#options.env.LOG_HMAC_KEY, subject)
    return this.#store.run(name, (quotas) =>
      quotas.lockStatus(`lock:${lockout}`, limits.lockouts[lockout], this.now()),
    )
  }

  async recordFailure(lockout: LockoutName, subject: Subject): Promise<LockResult> {
    const name = await subjectName(this.#options.env.LOG_HMAC_KEY, subject)
    return this.#store.run(name, (quotas) =>
      quotas.recordFailure(`lock:${lockout}`, limits.lockouts[lockout], this.now()),
    )
  }

  /** Da chiamare dopo un successo, es. login riuscito. */
  async clearFailures(lockout: LockoutName, subject: Subject): Promise<void> {
    const name = await subjectName(this.#options.env.LOG_HMAC_KEY, subject)
    await this.#store.run(name, (quotas) => quotas.reset(`lock:${lockout}`))
  }

  // --- ALTCHA e token del form ---

  /** Conta la richiesta e crea una challenge, più difficile se il traffico è anomalo. */
  async issueChallenge(purpose: AltchaPurpose) {
    const byIp = await this.consume('challengePerIp', this.ip)
    if (!byIp.allowed) {
      throw new AbuseRejection('quota:challengePerIp', 'rate_limited', byIp.retryAfter)
    }
    const { windowSeconds, thresholds } = limits.altcha.escalation.perPurpose
    // Oltre l'ultima soglia non serve contare: il limite tiene piccolo l'archivio
    const limit = Math.max(1, ...thresholds) + 1
    const byPurpose = await this.consumeWindows('challenges', [{ limit, seconds: windowSeconds }], {
      key: `purpose:${purpose}`,
    })
    const level = selectLevel({ perIp: byIp.used, perPurpose: byPurpose.used }, limits.altcha)
    const secret = this.#options.env.ALTCHA_HMAC_KEY
    const now = this.now()
    const challenge = await issueChallenge(secret, purpose, level, limits.altcha, now)
    const formToken = await issueFormToken(secret, purpose, challenge.parameters.nonce, now)
    return { challenge, formToken }
  }

  /** Verifica la soluzione e la registra come usata, nella stessa operazione atomica. */
  async checkAltcha(
    payload: string | undefined,
  ): Promise<AltchaResult | { valid: false; reason: 'replay' }> {
    const secret = this.#options.env.ALTCHA_HMAC_KEY
    const result = await verifyAltchaPayload(payload, secret, this.purpose, this.now())
    if (!result.valid) return result
    const shard = result.nonce.slice(0, REPLAY_SHARD_LENGTH)
    const isFirstUse = await this.claimOnce(
      `altcha-replay:${shard}`,
      result.nonce,
      result.remainingSeconds,
    )
    if (!isFirstUse) return { valid: false, reason: 'replay' }
    this.#altchaNonce = result.nonce
    return result
  }

  async enforceAltcha(payload: string | undefined): Promise<void> {
    const result = await this.checkAltcha(payload)
    if (!result.valid) throw new AbuseRejection(`altcha:${result.reason}`, 'invalid')
  }

  /** Va chiamato dopo `enforceAltcha`: il token vale solo con la soluzione arrivata insieme. */
  async enforceFormToken(token: string | undefined): Promise<void> {
    const nonce = this.#altchaNonce
    if (nonce === null) throw new AbuseRejection('form:no_altcha', 'invalid')
    const secret = this.#options.env.ALTCHA_HMAC_KEY
    const result = await verifyFormToken(
      token,
      secret,
      this.purpose,
      nonce,
      limits.form,
      this.now(),
    )
    if (!result.valid) throw new AbuseRejection(`form:${result.reason}`, 'invalid')
  }

  // --- Contenuto ---

  /**
   * Rifiuta gli indirizzi il cui dominio non può ricevere email. Fa una richiesta DNS: va chiamato
   * solo dopo ALTCHA e quote. Se il resolver non risponde si prosegue.
   */
  async enforceEmailDomain(email: string): Promise<void> {
    const { TEST_DOH_URL } = this.#options.env
    const result = await checkEmailDomain(email, {
      ...limits.emailDomain,
      timeoutMs: this.timeLimit(limits.emailDomain.timeoutMs),
      ...(TEST_DOH_URL && { resolverUrl: `${TEST_DOH_URL}/dns-query` }),
    })
    if (result === 'ok') return
    if (result === 'unknown') {
      logEvent({ event: 'dns_check_error', purpose: this.purpose })
      return
    }
    throw new AbuseRejection(`email_domain:${result}`, 'invalid')
  }

  // --- Log ---

  /** Registra il blocco senza dati personali. */
  async logBlock(reason: string): Promise<void> {
    const ip = await hashForLog(this.#options.env.LOG_HMAC_KEY, this.#options.ipKey, this.now())
    logEvent({ event: 'abuse_block', reason, purpose: this.purpose, ip })
  }
}

/** Prepara la protezione per una richiesta. Di solito si usa tramite `defineProtectedHandler`. */
export async function createAbuseGuard(event: H3Event, purpose: string): Promise<AbuseGuard> {
  const env = useRuntimeEnv(event)
  const ipKey = clientIpKey(event.headers)
  if (!ipKey) throw new AbuseRejection('missing_ip', 'rate_limited', 60)
  // In produzione un binding mancante è un errore (503): il ripiego in memoria esiste solo in dev
  const openQuotas = import.meta.dev
    ? (await import('./dev-quotas')).openDevQuotas
    : openDurableQuotas(useWorkerEnv(event).LIMITER, resolveAppEnv(env.APP_ENV), limits.quotaStore)
  return new AbuseGuard({
    purpose,
    env,
    ipKey,
    hooks: readTestHooks(env, event.headers),
    openQuotas,
  })
}
