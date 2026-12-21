/**
 * Codici d'errore restituiti dagli endpoint, tradotti dal client. Sono volutamente generici:
 * nessuna risposta rivela quale controllo è fallito. Il motivo resta solo nei log.
 */
export const API_ERRORS = ['invalid', 'rate_limited', 'unavailable'] as const
export type ApiErrorCode = (typeof API_ERRORS)[number]

export interface ApiErrorBody {
  error: ApiErrorCode
}
