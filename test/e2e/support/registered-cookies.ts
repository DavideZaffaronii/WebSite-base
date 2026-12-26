import { isRegisteredCookie, type CookieEntry } from '../../../shared/site/cookies.ts'

/**
 * `__Host-` e `__Secure-` sono prefissi che il browser accetta solo con HTTPS. Un sito che li usa in
 * produzione, in locale imposta lo stesso cookie senza prefisso: nel registro c'è il nome vero, nei test
 * arriva l'altro.
 */
const withoutPrefix = (name: string) => name.replace(/^__(?:Host|Secure)-/, '')

/** I nomi, tra quelli ricevuti in un test, che il registro non elenca: una volta sola, in ordine. */
export function unregisteredCookies(
  names: readonly string[],
  registry: readonly CookieEntry[],
): string[] {
  const known = registry.map((entry) => ({ ...entry, name: withoutPrefix(entry.name) }))
  return [...new Set(names)]
    .filter((name) => !isRegisteredCookie(known, withoutPrefix(name)))
    .sort()
}
