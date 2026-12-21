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
