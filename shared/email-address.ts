/**
 * Forma unica di un indirizzo: minuscolo e Unicode NFKC. Va usata prima di ogni confronto, così
 * `A@x.it` e `a@x.it` sono lo stesso indirizzo.
 */
export const normalizeEmail = (email: string): string =>
  email.normalize('NFKC').trim().toLowerCase()

/**
 * Domini di Gmail: qui i punti non contano, e i due domini portano alla stessa casella. Google lo dice
 * solo per questi (https://support.google.com/mail/answer/7436150 e /10313): negli indirizzi aziendali
 * gestiti da Gmail, come in quelli degli altri servizi, `anna.rossi` e `annarossi` sono due persone.
 */
const GMAIL_DOMAINS = ['gmail.com', 'googlemail.com']

/**
 * Chiave per i limiti: gli indirizzi che portano alla stessa casella (alias `nome+qualcosa@`, punti in
 * Gmail) contano come uno solo. Solo per contare: si scrive sempre all'indirizzo com'è stato dato.
 */
export function emailLimitKey(email: string): string {
  const normalized = normalizeEmail(email)
  const at = normalized.lastIndexOf('@')
  const local = normalized.slice(0, at).replace(/(?<=.)\+.*$/, '')
  if (!GMAIL_DOMAINS.includes(normalized.slice(at + 1))) return `${local}${normalized.slice(at)}`
  return `${local.replaceAll('.', '')}@${GMAIL_DOMAINS[0]}`
}

export const emailDomain = (email: string): string =>
  normalizeEmail(email).slice(normalizeEmail(email).lastIndexOf('@') + 1)
