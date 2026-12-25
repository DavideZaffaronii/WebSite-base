import type { ApiErrorBody } from '#shared/api-errors'

/** Perché un form non è stato inviato. Un codice e non un testo: cambiando lingua si traduce. */
export type FormError =
  | { type: 'invalid' | 'unavailable' | 'network' }
  /** Campi con un messaggio accanto, trovati nel browser prima di inviare */
  | { type: 'summary'; count: number }
  | { type: 'rateLimited'; unit: 'minutes' | 'hours'; count: number }

/**
 * Un errore che conosce solo il form di un progetto (password sbagliata, indirizzo già registrato).
 * `type` è la chiave del suo testo; `count`, se c'è, il numero con cui accordarlo.
 */
export interface ProjectFormError<Type extends string> {
  type: Type
  count?: number
}

/** Attesa oltre la quale il messaggio parla di ore */
const MAX_WAIT_IN_MINUTES = 90

/** Errore di `$fetch`. Si riconosce dal nome: la classe sta in un pacchetto interno di Nuxt. */
interface FetchFailure extends Error {
  response?: Response
  data?: ApiErrorBody
}
const isFetchFailure = (error: unknown): error is FetchFailure =>
  error instanceof Error && error.name === 'FetchError'

/**
 * Traduce ciò che `$fetch` ha lanciato verso un endpoint protetto (`defineProtectedHandler`). Il
 * messaggio per chi legge lo dà `useFormError()`.
 */
export function toFormError(error: unknown): FormError {
  if (!isFetchFailure(error)) {
    // TypeError: non è stato possibile scaricare un file del sito. Il resto è un guasto nostro
    return { type: error instanceof TypeError ? 'network' : 'unavailable' }
  }
  if (!error.response) return { type: 'network' }
  const code = error.data?.error
  if (code === 'rate_limited') {
    const minutes = Math.ceil((Number(error.response.headers.get('Retry-After')) || 60) / 60)
    // I limiti giornalieri possono chiedere un giorno di attesa: "1440 minuti" non dice nulla
    return minutes > MAX_WAIT_IN_MINUTES
      ? { type: 'rateLimited', unit: 'hours', count: Math.ceil(minutes / 60) }
      : { type: 'rateLimited', unit: 'minutes', count: Math.max(1, minutes) }
  }
  return { type: code === 'invalid' ? 'invalid' : 'unavailable' }
}
