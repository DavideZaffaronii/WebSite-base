/**
 * Sostituisce nei test unitari l'ingresso del Worker generato da Nitro (`#preset-entry`, vedi
 * vitest.config.ts): registra le richieste che lo raggiungono e risponde con il body ricevuto.
 */
export const forwarded: { method: string; path: string; body: string }[] = []

export default {
  async fetch(request: Request): Promise<Response> {
    const body = await request.text()
    forwarded.push({ method: request.method, path: new URL(request.url).pathname, body })
    return Response.json({ received: body.length })
  },
}
