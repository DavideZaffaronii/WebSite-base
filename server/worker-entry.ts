/**
 * Punto d'ingresso del Worker. Avvolge quello generato da Nitro per tre motivi:
 * 1. esportare le classi Durable Object di server/durable/, cosa che Nitro 2 non permette in modo
 *    ufficiale (con Nuxt 5 si userà `server.ts`: vedi docs/BASE-COMUNE.md);
 * 2. controllare le richieste PRIMA che Nitro ne legga tutto il contenuto in memoria;
 * 3. mettere le intestazioni di sicurezza su ogni risposta, anche quelle che non passano da Nuxt.
 *
 * Lo collega modules/worker/. In `yarn dev` non è attivo: si prova con `yarn preview` e gli e2e.
 */
import nitroHandler from '#preset-entry'
import { limits, site } from '#site-server'
import type { ApiErrorBody } from '../shared/api-errors'
import { checkRequestHead, isReadMethod, readBodyWithin } from './utils/abuse/request-guard'
import { resolveAppEnv } from './utils/app-env'
import { finalizeResponse } from './utils/http/security-headers'

export * from '#durable-objects'

const reject = (status: number, headers: Record<string, string> = {}) =>
  Response.json({ error: 'invalid' } satisfies ApiErrorBody, { status, headers })

async function handle(
  request: Request,
  pathname: string,
  env: Env,
  context: WorkerContext,
): Promise<Response> {
  const appEnv = resolveAppEnv(env.APP_ENV)
  const { method, headers } = request
  const guard = checkRequestHead(
    { method, pathname, headers },
    { request: limits.request, site, appEnv },
  )
  if (!guard.ok) {
    return reject(guard.status, guard.status === 405 ? { Allow: 'GET, HEAD, POST' } : {})
  }
  if (isReadMethod(method)) return nitroHandler.fetch(request, env, context)

  const body = await readBodyWithin(request.body, guard.policy.maxBodyBytes)
  if (!body) return reject(413)
  return nitroHandler.fetch(new Request(request, { body }), env, context)
}

export default {
  ...nitroHandler,
  async fetch(request: Request, env: Env, context: WorkerContext): Promise<Response> {
    const { pathname } = new URL(request.url)
    const response = await handle(request, pathname, env, context)
    return finalizeResponse(pathname, response, resolveAppEnv(env.APP_ENV))
  },
}
