/** Controlli sui testi scritti dalle persone, uguali nel browser e sul server. */

/** Controllo (compresi \r e \n), separatori di riga Unicode e caratteri che invertono il testo */
const UNSAFE = /[\p{Cc}\u2028\u2029\u200E\u200F\u202A-\u202E\u2066-\u2069]/u

/** Vero se il testo può stare su una riga: niente a capo, che permetterebbero di aggiungere
 * intestazioni a un'email (header injection). */
export const isSafeLine = (text: string): boolean => !UNSAFE.test(text)

/** Come `isSafeLine`, ma ammette a capo e tabulazioni. */
export const isSafeText = (text: string): boolean => isSafeLine(text.replace(/[\r\n\t]/g, ''))

/** Un solo modo di scrivere le lettere accentate e gli a capo. */
export const normalizeText = (text: string): string =>
  text.normalize('NFC').replace(/\r\n?/g, '\n').trim()

const LINK = /(?:https?:\/\/|www\.)[^\s<>"')\]]*|\[(?:url|link)\b/gi

/** NFKC riporta alla forma normale i caratteri "larghi" usati per nascondere un link. */
const findLinks = (text: string) => text.normalize('NFKC').match(LINK) ?? []

export const countLinks = (text: string): number => findLinks(text).length

/** Vero se, tolti i link, non resta nemmeno una parola. */
export const hasOnlyLinks = (text: string): boolean =>
  countLinks(text) > 0 && !/\p{L}{2,}/u.test(text.normalize('NFKC').replace(LINK, ' '))
