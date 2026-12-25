import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  checkEmailDomain,
  hasMailServer,
  toPublicHostname,
} from '../../../server/utils/abuse/email-domain.ts'
import { limits } from '../../fixtures/site-example/limits.ts'

const config = { ...limits.emailDomain, blockedDomains: ['spam.example'] }

/** Finto resolver: restituisce la risposta indicata e registra gli URL richiesti. */
function resolver(body: unknown, status = 200) {
  const requested: string[] = []
  const fetcher = ((url: URL) => {
    requested.push(String(url))
    return Promise.resolve(Response.json(body, { status }))
  }) as unknown as typeof fetch
  return { fetcher, requested }
}
const mx = (data: string) => ({ Status: 0, Answer: [{ type: 15, data }] })

describe('nome a dominio', () => {
  it('accetta solo nomi pubblici, in forma punycode', () => {
    expect(toPublicHostname('azienda.it')).toBe('azienda.it')
    expect(toPublicHostname('città.it')).toBe('xn--citt-3na.it')
    for (const domain of [
      'localhost',
      'server.local',
      // Nomi riservati, che non hanno un server di posta pubblico
      'servizio.onion',
      'db.internal',
      'prova.invalid',
      '1.0.0.127.in-addr.arpa',
      '127.0.0.1',
      '0x7f.1',
      '2130706433',
      '[::1]',
      '169.254.169.254',
      'azienda.it:8080',
      'azienda.it/percorso',
      'a@azienda.it',
      'azienda.it#x',
      'azienda..it',
      '-azienda.it',
      'it',
      '',
    ]) {
      expect(toPublicHostname(domain), domain).toBeNull()
    }
  })
})

describe('server di posta', () => {
  const check = (body: unknown, status?: number) =>
    hasMailServer('azienda.it', config, resolver(body, status).fetcher)

  it('distingue domini che ricevono email, che non le ricevono e risposte incerte', async () => {
    expect(await check(mx('10 mail.azienda.it.'))).toBe(true)
    expect(await check(mx('0 .'))).toBe(false)
    expect(await check({ Status: 3 })).toBe(false)
    expect(await check({ Status: 0 })).toBe(false)
    expect(await check({ Status: 2 })).toBeNull()
    expect(await check({}, 500)).toBeNull()
    const broken = (() => Promise.reject(new Error('rete'))) as unknown as typeof fetch
    expect(await hasMailServer('azienda.it', config, broken)).toBeNull()
  })

  it('si arrende dopo il tempo massimo', async () => {
    const hanging = ((_: URL, { signal }: RequestInit) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('scaduto')))
      })) as unknown as typeof fetch
    expect(await hasMailServer('azienda.it', { ...config, timeoutMs: 100 }, hanging)).toBeNull()
  })

  it('non segue i redirect del resolver: un 3xx è una risposta incerta', async () => {
    const options: RequestInit[] = []
    // Come fetch: segue il redirect, verso un indirizzo scelto da altri, salvo `redirect: 'manual'`
    const fetcher = ((_: URL, init: RequestInit) => {
      options.push(init)
      return Promise.resolve(
        init.redirect === 'manual'
          ? new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/' } })
          : Response.json(mx('10 mail.azienda.it.')),
      )
    }) as unknown as typeof fetch
    expect(await hasMailServer('azienda.it', config, fetcher)).toBeNull()
    expect(options.map(({ redirect }) => redirect)).toEqual(['manual'])
  })

  it('interroga solo il resolver configurato, con il solo dominio', async () => {
    const { fetcher, requested } = resolver(mx('10 mail.azienda.it.'))
    expect(await checkEmailDomain('Mario.Rossi@Azienda.it', config, fetcher)).toBe('ok')
    expect(requested).toEqual(['https://cloudflare-dns.com/dns-query?name=azienda.it&type=MX'])
  })

  it('non fa richieste per domini non validi o bloccati', async () => {
    const { fetcher, requested } = resolver(mx('10 x.'))
    expect(await checkEmailDomain('a@127.0.0.1', config, fetcher)).toBe('hostname')
    expect(await checkEmailDomain('a@spam.example', config, fetcher)).toBe('blocked')
    expect(await checkEmailDomain('a@mail.spam.example', config, fetcher)).toBe('blocked')
    expect(requested).toEqual([])
  })
})

describe('domini usa e getta', () => {
  afterEach(() => {
    vi.doUnmock('#disposable-domains')
    vi.resetModules()
  })

  it('si controllano solo se l’elenco è attivo', async () => {
    const { fetcher } = resolver(mx('10 x.'))
    expect(await checkEmailDomain('a@mailinator.com', config, fetcher)).toBe('ok')

    vi.resetModules()
    vi.doMock('#disposable-domains', () => ({
      loadDisposableCheck: () =>
        import('disposable-email-domains-js').then((module) => module.isDisposableEmailDomain),
    }))
    const enabled = await import('../../../server/utils/abuse/email-domain.ts')
    expect(await enabled.checkEmailDomain('a@mailinator.com', config, fetcher)).toBe('disposable')
    expect(await enabled.checkEmailDomain('a@azienda.it', config, fetcher)).toBe('ok')
  })
})
