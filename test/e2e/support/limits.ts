import type { Quota } from '../../../shared/site/limits-schema.ts'

/**
 * La finestra che scatta per prima quando le richieste arrivano tutte insieme: quella con meno
 * tentativi e, a parità, la più lunga. In site/limits.ts possono essere scritte in qualunque ordine.
 */
export const tightestWindow = ({ windows }: Quota) =>
  windows.toSorted((a, b) => a.limit - b.limit || b.seconds - a.seconds)[0]!
