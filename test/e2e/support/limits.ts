import { limits } from '../../../site/limits.ts'
import type { Quota } from '../../../shared/site/limits-schema.ts'

/**
 * La finestra che scatta per prima quando le richieste arrivano tutte insieme: quella con meno
 * tentativi e, a parità, la più lunga. In site/limits.ts possono essere scritte in qualunque ordine.
 */
export const tightestWindow = ({ windows }: Quota) =>
  windows.toSorted((a, b) => a.limit - b.limit || b.seconds - a.seconds)[0]!

/**
 * Wrangler conta le raffiche per minuto di orologio (la documentazione di Cloudflare non dice come lo
 * fa la rete vera): richieste a cavallo di due minuti finiscono in due conteggi e possono non superare
 * mai il limite. Se succede la misura non vale e si ripete da capo; `send` deve usare un IP nuovo a
 * ogni chiamata.
 */
export async function withinOneWindow<T>(send: () => Promise<T>): Promise<T> {
  const currentWindow = () => Math.floor(Date.now() / (limits.burst.periodSeconds * 1000))
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = currentWindow()
    const result = await send()
    if (currentWindow() === before) return result
  }
  throw new Error('Le richieste non stanno in una sola finestra: il Worker è troppo lento')
}
