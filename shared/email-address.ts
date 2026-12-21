/**
 * Forma unica di un indirizzo: minuscolo e Unicode NFKC. Va usata prima di ogni confronto, così
 * `A@x.it` e `a@x.it` sono lo stesso indirizzo.
 */
export const normalizeEmail = (email: string): string =>
  email.normalize('NFKC').trim().toLowerCase()

/** Chiave per i limiti: gli alias `nome+qualcosa@` contano come l'indirizzo base. */
export function emailLimitKey(email: string): string {
  const normalized = normalizeEmail(email)
  const at = normalized.lastIndexOf('@')
  return `${normalized.slice(0, at).replace(/(?<=.)\+.*$/, '')}${normalized.slice(at)}`
}

export const emailDomain = (email: string): string =>
  normalizeEmail(email).slice(normalizeEmail(email).lastIndexOf('@') + 1)
