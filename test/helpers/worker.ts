/** Esegue un endpoint di `server/api/` in un test unitario, con binding di Cloudflare finti. */
import { createApp, defineEventHandler, toWebHandler, type EventHandler } from 'h3'
import { openDevQuotas } from '../../server/utils/abuse/dev-quotas.ts'
import type { OpenQuotaObject } from '../../server/utils/abuse/quota-store.ts'
import { invalidProjectVars } from '../../scripts/lib/project-env.ts'
import { projectEnv } from '../../site/env.ts'
import { projectTestEnv } from '../fixtures/project-env.ts'

// Senza questo controllo ogni endpoint risponderebbe 503, e alcuni test aspetterebbero minuti
const invalid = invalidProjectVars(projectEnv, projectTestEnv)
if (invalid.length > 0) {
  throw new Error(
    `Variabili di site/env.ts senza un valore finto valido per i test: ${invalid.join(', ')}. ` +
      'Dichiaralo in test/fixtures/project-env.ts (docs/SEGRETI.md, "Aggiungere un segreto")',
  )
}

/** Tutti i segreti obbligatori. Prima quelli del progetto: non sostituiscono quelli della base. */
export const TEST_SECRETS = {
  ...projectTestEnv,
  ALTCHA_HMAC_KEY: 'chiave-altcha-di-prova-'.repeat(2),
  LOG_HMAC_KEY: 'chiave-log-di-prova-'.repeat(2),
}

/** Namespace Durable Object finto: registra come viene usato e risponde con il motore vero. */
export function fakeNamespace(open: OpenQuotaObject = openDevQuotas) {
  const calls: { jurisdiction: string[]; names: string[]; options: unknown[] } = {
    jurisdiction: [],
    names: [],
    options: [],
  }
  // I nomi sono HMAC deterministici: il prefisso separa i contatori di test diversi
  const prefix = `${crypto.randomUUID()}:`
  const namespace = {
    idFromName(name: string) {
      calls.names.push(name)
      return prefix + name
    },
    get(id: string, options?: unknown) {
      calls.options.push(options)
      return open(id) as Awaited<ReturnType<OpenQuotaObject>>
    },
    jurisdiction(name: string) {
      calls.jurisdiction.push(name)
      return namespace
    },
  }
  return { namespace, calls }
}

export function createTestEnv(overrides: Record<string, unknown> = {}) {
  return {
    APP_ENV: 'development',
    EMAIL_PROVIDER: 'mailpit',
    TEST_HOOKS: 'true',
    LIMITER: fakeNamespace().namespace,
    ...TEST_SECRETS,
    ...overrides,
  }
}

interface CallOptions {
  body?: unknown
  headers?: Record<string, string>
  ip?: string | null
}

export function serve(handler: EventHandler, env: Record<string, unknown> = createTestEnv()) {
  const pending: Promise<unknown>[] = []
  const app = createApp()
    .use(
      defineEventHandler((event) => {
        event.waitUntil = (promise) => void pending.push(promise)
      }),
    )
    .use(handler)
  const handle = toWebHandler(app)
  return {
    /** Attende il lavoro avviato con `waitUntil`, dopo la risposta. */
    settle: () => Promise.all(pending),
    async post({ body = {}, headers = {}, ip = '203.0.113.7' }: CallOptions = {}) {
      const request = new Request('http://localhost/api/prova', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(ip && { 'CF-Connecting-IP': ip }),
          ...headers,
        },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      })
      const response = await handle(request, { cloudflare: { env } })
      const text = await response.text()
      return {
        status: response.status,
        headers: response.headers,
        body: text ? (JSON.parse(text) as unknown) : null,
      }
    },
  }
}
