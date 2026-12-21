import type { H3Event } from 'h3'

/**
 * Binding e variabili del Worker (tipi generati da `yarn cf:types`).
 * In `yarn dev` li emula Nitro; Durable Object e Rate Limiting lì non esistono.
 */
export function useWorkerEnv(event: H3Event): Env {
  const cloudflare: unknown = event.context.cloudflare
  if (typeof cloudflare === 'object' && cloudflare !== null && 'env' in cloudflare) {
    return cloudflare.env as Env
  }
  throw new Error('Binding di Cloudflare non disponibili')
}
