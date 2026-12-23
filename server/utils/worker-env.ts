import type { H3Event } from 'h3'

/**
 * Binding e variabili del Worker (tipi generati da `yarn cf:types`).
 * In `yarn dev` li emula Nitro: ci sono tutti, ma ogni chiamata a un Durable Object di questo Worker
 * fallisce ("internal error"), perché lì il Worker che ne esporta la classe non gira. Per questo un
 * ripiego per lo sviluppo si sceglie con `import.meta.dev`, non dalla mancanza del binding.
 */
export function useWorkerEnv(event: H3Event): Env {
  const cloudflare: unknown = event.context.cloudflare
  if (typeof cloudflare === 'object' && cloudflare !== null && 'env' in cloudflare) {
    return cloudflare.env as Env
  }
  throw new Error('Binding di Cloudflare non disponibili')
}
