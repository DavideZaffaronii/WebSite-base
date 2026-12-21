/** IPv4 in notazione decimale, senza zeri iniziali */
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?!$)|$)){4}$/

/** Espande un IPv6 nei suoi otto gruppi; null se non è valido. */
function expandIpv6(address: string): string[] | null {
  let source = address.toLowerCase()
  // Forma mista, es. ::ffff:192.0.2.1
  const [, head, ipv4] = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(source) ?? []
  if (head && ipv4) {
    if (!IPV4.test(ipv4)) return null
    const [a = 0, b = 0, c = 0, d = 0] = ipv4.split('.').map(Number)
    source = `${head}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const halves = source.split('::')
  if (halves.length > 2) return null
  const [left = [], right = []] = halves.map((half) => (half ? half.split(':') : []))
  const missing = 8 - left.length - right.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  const groups = [...left, ...Array<string>(missing).fill('0'), ...right]
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return null
  return groups.map((group) => group.replace(/^0+(?=.)/, ''))
}

/**
 * Chiave dei limiti per un indirizzo IP: IPv4 intero, IPv6 ridotto al prefisso /64, perché chi ha
 * un blocco /64 può cambiare indirizzo a ogni richiesta. Null se l'indirizzo non è valido.
 */
export function toIpKey(address: string): string | null {
  if (IPV4.test(address)) return address
  const groups = expandIpv6(address)
  if (!groups) return null
  // IPv4 scritto come IPv6: deve condividere la chiave con la forma normale
  if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    const [high = 0, low = 0] = groups.slice(6).map((group) => Number.parseInt(group, 16))
    return [high >> 8, high & 255, low >> 8, low & 255].join('.')
  }
  return `${groups.slice(0, 4).join(':')}::/64`
}

/**
 * IP di chi fa la richiesta, solo da `CF-Connecting-IP`: lo scrive Cloudflare e il client non può
 * modificarlo. X-Forwarded-For, X-Real-IP e Forwarded si possono falsificare e vengono ignorati.
 * Null se manca: la richiesta va rifiutata, mai contata su una chiave comune.
 */
export function clientIpKey(headers: Headers): string | null {
  const address = headers.get('CF-Connecting-IP')?.trim()
  if (address) return toIpKey(address)
  // `yarn dev` non passa da Cloudflare
  return import.meta.dev ? '127.0.0.1' : null
}
