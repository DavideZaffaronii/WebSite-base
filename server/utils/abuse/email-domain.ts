/**
 * Controlli sul dominio dell'indirizzo di chi scrive. L'unica richiesta in uscita va al resolver DNS
 * fisso di site/limits.ts e contiene solo il dominio, già validato: mai verso indirizzi scelti
 * dall'utente. Se il resolver non risponde si prosegue, per non perdere messaggi veri.
 */
import { loadDisposableCheck } from '#disposable-domains'
import { emailDomain } from '../../../shared/email-address'
import type { Limits } from '../../../shared/site/limits-schema'

const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?!\d+$)[a-z0-9-]{2,63}$/
const RESERVED = /(?:^|\.)(?:localhost|local|internal|invalid|onion|arpa)$/
const MX_RECORD = 15
const NXDOMAIN = 3

/** Dominio in forma punycode, oppure null se non è un nome a dominio pubblico (IP, localhost…). */
export function toPublicHostname(domain: string): string | null {
  let hostname: string
  try {
    hostname = new URL(`http://${domain}`).hostname
  } catch {
    return null
  }
  // URL ignorerebbe porta, percorso e credenziali: se c'è altro oltre al nome non è un dominio
  if (/[/?#@:\\[\]%\s]/.test(domain)) return null
  return HOSTNAME.test(hostname) && !RESERVED.test(hostname) ? hostname : null
}

interface DnsAnswer {
  type?: number
  data?: string
}

/** Vero se il dominio può ricevere email, falso se di sicuro non può, null se non si sa. */
export async function hasMailServer(
  hostname: string,
  { resolverUrl, timeoutMs }: Pick<Limits['emailDomain'], 'resolverUrl' | 'timeoutMs'>,
  fetcher: typeof fetch = fetch,
): Promise<boolean | null> {
  try {
    const url = new URL(resolverUrl)
    url.searchParams.set('name', hostname)
    url.searchParams.set('type', 'MX')
    const response = await fetcher(url, {
      headers: { Accept: 'application/dns-json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return null
    const { Status, Answer = [] } = (await response.json()) as {
      Status?: number
      Answer?: DnsAnswer[]
    }
    if (Status === NXDOMAIN) return false
    if (Status !== 0) return null
    // "0 ." significa: questo dominio non riceve email (RFC 7505)
    return Answer.some(({ type, data }) => type === MX_RECORD && !/^\d+\s+\.$/.test(data ?? ''))
  } catch {
    return null
  }
}

export type EmailDomainResult = 'ok' | 'unknown' | 'hostname' | 'blocked' | 'disposable' | 'no_mx'

export async function checkEmailDomain(
  email: string,
  config: Limits['emailDomain'],
  fetcher?: typeof fetch,
): Promise<EmailDomainResult> {
  const hostname = toPublicHostname(emailDomain(email))
  if (!hostname) return 'hostname'
  const isBlocked = config.blockedDomains.some(
    (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
  )
  if (isBlocked) return 'blocked'
  if (loadDisposableCheck) {
    const isDisposable = await loadDisposableCheck()
    if (isDisposable(hostname)) return 'disposable'
  }
  if (!config.checkMx) return 'ok'
  const result = await hasMailServer(hostname, config, fetcher)
  if (result === null) return 'unknown'
  return result ? 'ok' : 'no_mx'
}
