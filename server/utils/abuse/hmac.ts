const encoder = new TextEncoder()
const keys = new Map<string, Promise<CryptoKey>>()

function importKey(secret: string): Promise<CryptoKey> {
  if (!secret) throw new Error('Chiave HMAC vuota')
  let key = keys.get(secret)
  if (!key) {
    key = crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify'],
    )
    // Segreti e chiavi del giorno: poche voci, il limite evita che crescano senza fine
    if (keys.size >= 16) keys.clear()
    keys.set(secret, key)
  }
  return key
}

const toHex = (buffer: ArrayBuffer) =>
  [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('')

/**
 * HMAC-SHA256 in esadecimale. `scope` separa gli usi della stessa chiave: due scopi diversi non
 * danno mai lo stesso risultato per lo stesso testo.
 */
export async function hmac(secret: string, scope: string, message: string): Promise<string> {
  const data = encoder.encode(`${scope}\0${message}`)
  return toHex(await crypto.subtle.sign('HMAC', await importKey(secret), data))
}

/** Confronto a tempo costante, fatto da Web Crypto. */
export async function verifyHmac(
  secret: string,
  scope: string,
  message: string,
  signature: string,
): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(signature)) return false
  const bytes = Uint8Array.from(signature.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
  const data = encoder.encode(`${scope}\0${message}`)
  return crypto.subtle.verify('HMAC', await importKey(secret), bytes, data)
}
