/** Moduli creati durante il build da modules/worker/ e modules/site/. */
interface WorkerContext {
  waitUntil: (promise: Promise<unknown>) => void
  passThroughOnException: () => void
}

/** Punto d'ingresso originale di Nitro per Cloudflare */
declare module '#preset-entry' {
  const handler: {
    fetch: (request: Request, env: Env, context: WorkerContext) => Promise<Response>
  }
  export default handler
}

/** Tutte le classi esportate dai file di server/durable/ */
declare module '#durable-objects' {}

/** Gestore degli errori di Nuxt, richiamato da server/error-handler.ts */
declare module '#nuxt-error-handler' {
  import type { NitroErrorHandler } from 'nitropack/types'

  const handler: NitroErrorHandler
  export default handler
}

/** Elenco dei domini usa e getta: `null` se disattivato in site/limits.ts */
declare module '#disposable-domains' {
  export const loadDisposableCheck: (() => Promise<(domain: string) => boolean>) | null
}
