/**
 * Variabili d'ambiente e segreti del Worker, controllati prima dell'uso. Se qualcosa non va,
 * l'errore contiene solo i nomi delle variabili, mai i valori.
 *
 * I segreti restano nei binding del Worker e si leggono solo da qui: non passano da runtimeConfig,
 * quindi non possono finire per sbaglio nella parte pubblica. Quelli del progetto si aggiungono in
 * site/env.ts.
 */
import type { H3Event } from 'h3'
import { z } from 'zod'
import { projectEnv } from '../../site/env'
import { APP_ENVS, resolveAppEnv } from './app-env'
import { useWorkerEnv } from './worker-env'

/** 32 byte in base64 sono 44 caratteri; sotto i 32 la chiave è sicuramente debole */
const secret = z.string().min(32)
const LOCAL_URL = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}$/
const localUrl = z.string().regex(LOCAL_URL)

/** Riservate ai test, comprese quelle aggiunte da un progetto: fuori dallo sviluppo non sono ammesse */
const TEST_VARIABLE = /^TEST_/

const envSchema = z
  .object({
    // Prima quelle del progetto: non possono sostituire una regola della base
    ...projectEnv,
    APP_ENV: z.enum(APP_ENVS),
    EMAIL_PROVIDER: z.enum(['console', 'mailpit', 'brevo']),
    ALTCHA_HMAC_KEY: secret,
    LOG_HMAC_KEY: secret,
    BREVO_API_KEY: z.string().optional(),
    MAILPIT_URL: localUrl.default('http://127.0.0.1:8025'),
    /** Agganci dei test e2e: orologio, guasti, limiti di tempo, finti servizi. Solo in sviluppo */
    TEST_HOOKS: z.literal('true').optional(),
    TEST_DOH_URL: localUrl.optional(),
    TEST_BREVO_URL: localUrl.optional(),
  })
  .superRefine((env, context) => {
    const reject = (name: string) =>
      context.addIssue({ code: 'custom', path: [name], message: 'non ammessa in questo ambiente' })
    // Un ambiente mancante o sconosciuto vale produzione
    if (env.APP_ENV !== 'development' && env.EMAIL_PROVIDER !== 'brevo') reject('EMAIL_PROVIDER')
    if (env.EMAIL_PROVIDER === 'brevo' && !env.BREVO_API_KEY) reject('BREVO_API_KEY')
    if (env.ALTCHA_HMAC_KEY === env.LOG_HMAC_KEY) reject('LOG_HMAC_KEY')
  })

export type RuntimeEnv = z.output<typeof envSchema>

export class EnvError extends Error {
  override name = 'EnvError'
  readonly variables: string[]

  constructor(variables: string[]) {
    super(`Variabili d'ambiente mancanti o non valide: ${variables.join(', ')}`)
    this.variables = variables
  }
}

export function parseRuntimeEnv(source: Record<string, unknown>): RuntimeEnv {
  const APP_ENV = resolveAppEnv(source.APP_ENV)
  // Si controllano qui e non nello schema, che ignora le variabili che non conosce
  const forbidden = Object.keys(source).filter(
    (name) => APP_ENV !== 'development' && TEST_VARIABLE.test(name) && source[name] !== undefined,
  )
  const result = envSchema.safeParse({ ...source, APP_ENV })
  if (result.success && forbidden.length === 0) return result.data
  // I messaggi di Zod possono citare il valore ricevuto: si usa solo il nome
  const invalid = result.error?.issues.map(({ path }) => String(path[0])) ?? []
  const names = [...forbidden, ...invalid]
  throw new EnvError([...new Set(names)])
}

const cache = new WeakMap<object, RuntimeEnv>()

/** Variabili valide del Worker. Lancia `EnvError` se la configurazione non è completa. */
export function getRuntimeEnv(env: object): RuntimeEnv {
  const cached = cache.get(env)
  if (cached) return cached
  // In `yarn dev` porte e provider si possono cambiare anche dalla riga di comando
  const overrides = import.meta.dev
    ? {
        ...(process.env.EMAIL_PROVIDER && { EMAIL_PROVIDER: process.env.EMAIL_PROVIDER }),
        MAILPIT_URL: `http://127.0.0.1:${process.env.MAILPIT_HTTP_PORT ?? 8025}`,
      }
    : {}
  const parsed = parseRuntimeEnv({ ...env, ...overrides })
  cache.set(env, parsed)
  return parsed
}

export const useRuntimeEnv = (event: H3Event): RuntimeEnv => getRuntimeEnv(useWorkerEnv(event))
