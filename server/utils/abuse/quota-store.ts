/**
 * Accesso alle quote: un Durable Object per soggetto. Se non risponde entro il tempo massimo si
 * lancia `QuotaUnavailableError` e la richiesta riceve 503: mai proseguire senza controlli.
 */
import { emailLimitKey } from '../../../shared/email-address'
import type { Limits } from '../../../shared/site/limits-schema'
import type { AppEnv } from '../app-env'
import { hmac } from './hmac'
import type { LockoutRule, LockResult, QuotaResult, QuotaWindow } from './quota-engine'
import type { SimulatedFault } from './test-hooks'

/** Contatori di un soggetto. Stessi metodi del Durable Object `Limiter`. */
export interface QuotaObject {
  consume: (bucket: string, windows: QuotaWindow[], now: number) => Promise<QuotaResult>
  peek: (bucket: string, windows: QuotaWindow[], now: number) => Promise<QuotaResult>
  claimOnce: (id: string, ttlSeconds: number, now: number) => Promise<boolean>
  recordFailure: (bucket: string, rule: LockoutRule, now: number) => Promise<LockResult>
  lockStatus: (bucket: string, rule: LockoutRule, now: number) => Promise<LockResult>
  reset: (bucket: string) => Promise<void>
}

export type OpenQuotaObject = (name: string) => QuotaObject | Promise<QuotaObject>

export class QuotaUnavailableError extends Error {
  override name = 'QuotaUnavailableError'
}

/** Parte di DurableObjectNamespace che serve qui: nei test si sostituisce con una finta. */
interface LimiterNamespace<Id> {
  idFromName: (name: string) => Id
  get: (id: Id, options?: { locationHint?: 'weur' | 'eeur' }) => QuotaObject
}

/**
 * Fuori dallo sviluppo locale i contatori restano nella UE. In locale la giurisdizione non è
 * supportata: workerd risponde "Jurisdiction restrictions are not implemented in workerd."
 * La scelta dipende dall'ambiente, non da un tentativo fallito: in produzione un errore si vede.
 */
export function openDurableQuotas<Id>(
  namespace: LimiterNamespace<Id> & { jurisdiction: (name: 'eu') => LimiterNamespace<Id> },
  appEnv: AppEnv,
  { jurisdiction, locationHint }: Limits['quotaStore'],
): OpenQuotaObject {
  const restricted = appEnv !== 'development' && jurisdiction
  return (name) => {
    // Qui dentro, e non prima: se la giurisdizione non fosse disponibile la richiesta riceve 503
    const scoped = restricted ? namespace.jurisdiction(jurisdiction) : namespace
    return scoped.get(scoped.idFromName(name), locationHint ? { locationHint } : undefined)
  }
}

/** Chi viene contato. `key` è libera: id di un account, di un utente, di un endpoint… */
export type Subject = { ip: string } | { email: string } | { key: string }

/**
 * Nome dell'oggetto: HMAC con chiave fissa, così IP ed email non compaiono da nessuna parte. A
 * differenza dei log la chiave NON cambia ogni giorno: altrimenti a mezzanotte i contatori
 * ripartirebbero da zero.
 */
export function subjectName(secret: string, subject: Subject): Promise<string> {
  // Maiuscole, alias `+tag` e punti di Gmail contano come lo stesso indirizzo
  if ('email' in subject) return hmac(secret, 'quota-email', emailLimitKey(subject.email))
  const [[kind, value] = ['', '']] = Object.entries(subject)
  return hmac(secret, `quota-${kind}`, value)
}

interface QuotaStoreOptions {
  open: OpenQuotaObject
  timeoutMs: number
  fault?: SimulatedFault | null
}

export class QuotaStore {
  readonly #options: QuotaStoreOptions

  constructor(options: QuotaStoreOptions) {
    this.#options = options
  }

  /** Esegue un'operazione sui contatori di un soggetto, entro il tempo massimo. */
  async run<T>(name: string, action: (quotas: QuotaObject) => Promise<T>): Promise<T> {
    const { open, timeoutMs, fault } = this.#options
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new QuotaUnavailableError('timeout')), timeoutMs)
    })
    const attempt = async () => {
      if (fault === 'quota-store') throw new Error('guasto simulato')
      if (fault === 'quota-timeout') await new Promise((resolve) => setTimeout(resolve, 60_000))
      return action(await open(name))
    }
    try {
      return await Promise.race([attempt(), timeout])
    } catch (error) {
      if (error instanceof QuotaUnavailableError) throw error
      throw new QuotaUnavailableError(error instanceof Error ? error.name : 'errore', {
        cause: error,
      })
    } finally {
      clearTimeout(timer)
    }
  }
}
