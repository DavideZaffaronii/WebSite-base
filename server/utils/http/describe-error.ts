/**
 * Descrive un errore senza riportarne il messaggio, che può contenere dati della richiesta.
 * Il tipo e i punti del codice bastano a trovare la causa.
 */
export function describeError(error: unknown): { type: string; stack: string[] } {
  if (!(error instanceof Error)) return { type: typeof error, stack: [] }
  const cause = error.cause instanceof Error ? error.cause : error
  const stack = (cause.stack ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .slice(0, 8)
  return { type: cause.name, stack }
}

/** Una parte del percorso con cifre, simboli o molto lunga può essere un identificativo o un token */
const VARIABLE_SEGMENT = /[^a-z-]|^.{31,}$/i

/** Percorso da scrivere nei log, senza query string: `/it/ordini/A12` diventa `/it/ordini/:x`. */
export const describePath = (url: string) =>
  url
    .split('?', 1)[0]!
    .split('/')
    .map((segment) => (VARIABLE_SEGMENT.test(segment) ? ':x' : segment))
    .join('/')
