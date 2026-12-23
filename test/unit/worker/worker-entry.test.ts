/** Ingresso del Worker: i controlli fatti prima che la richiesta arrivi a Nuxt. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UNDECLARED_ENDPOINT } from '../../../server/utils/abuse/request-guard.ts'
import worker from '../../../server/worker-entry.ts'
import nitro, { forwarded } from '../../helpers/preset-entry.ts'
import { limits, securityHeaders } from '../../helpers/site-server.ts'
import { TEST_SECRETS } from '../../helpers/worker.ts'

const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
const logs = () =>
  warn.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, string>)
beforeEach(() => {
  warn.mockClear()
  forwarded.length = 0
})

const IP = '203.0.113.7'
const burstLimiter = (success = true) => ({
  limit: vi.fn((_: { key: string }) => Promise.resolve({ success })),
})

function createEnv(overrides: Record<string, unknown> = {}) {
  return {
    APP_ENV: 'development',
    EMAIL_PROVIDER: 'mailpit',
    BURST_LIMITER: burstLimiter(),
    ...TEST_SECRETS,
    ...overrides,
  }
}

interface CallOptions {
  method?: string
  path?: string
  headers?: Record<string, string>
  body?: BodyInit
}

function call(env: Record<string, unknown>, options: CallOptions = {}) {
  const { method = 'POST', path = '/api/contact', headers = {}, body = '{"a":1}' } = options
  const hasBody = method !== 'GET'
  const request = new Request(`http://localhost:8787${path}`, {
    method,
    headers: {
      ...(hasBody && { Origin: 'http://localhost:8787', 'Content-Type': 'application/json' }),
      'CF-Connecting-IP': IP,
      ...headers,
    },
    ...(hasBody && { body, duplex: 'half' }),
  } as RequestInit)
  const context = { waitUntil: () => undefined, passThroughOnException: () => undefined }
  return worker.fetch(request, env as never, context as never)
}

const errorOf = async (response: Response) => [response.status, await response.json()]

describe('richieste che modificano dati', () => {
  it('una richiesta valida arriva a Nuxt con il suo contenuto, dopo il conteggio delle raffiche', async () => {
    const env = createEnv()
    const response = await call(env)
    expect(response.status).toBe(200)
    expect(forwarded).toEqual([{ method: 'POST', path: '/api/contact', body: '{"a":1}' }])
    expect(env.BURST_LIMITER.limit).toHaveBeenCalledExactlyOnceWith({ key: `${IP}|/api/contact` })
  })

  it('la regola di un endpoint vale comunque sia scritto il suo indirizzo', async () => {
    const env = createEnv()
    // Per il router sono tutti /api/contact: un `?` codificato apre la query
    const forms = [
      '/api/contact',
      '/api/contact/',
      '/api/%63ontact',
      '/api/contact%3F',
      '/api/contact%3Fa=1',
    ]
    for (const path of forms) await call(env, { path })
    const keys = env.BURST_LIMITER.limit.mock.calls.map(([{ key }]) => key)
    expect(keys).toEqual(forms.map(() => `${IP}|/api/contact`))
    // Il limite di dimensione è quello dell'endpoint, non quello predefinito
    const { maxBodyBytes } = limits.request.endpoints['/api/challenge']!
    expect(maxBodyBytes).toBeLessThan(limits.request.defaults.maxBodyBytes)
    const body = 'x'.repeat(maxBodyBytes + 1)
    for (const path of ['/api/challenge', '/api/challenge%3F']) {
      expect((await call(env, { path, body })).status, path).toBe(413)
    }
  })

  it('i percorsi senza una regola condividono un solo contatore di raffiche per IP', async () => {
    const env = createEnv()
    for (const path of ['/api/a1', '/api/a2', '/api/ordini/3', '/altro']) await call(env, { path })
    const keys = env.BURST_LIMITER.limit.mock.calls.map(([{ key }]) => key)
    expect(new Set(keys)).toEqual(new Set([`${IP}|${UNDECLARED_ENDPOINT}`]))
    expect(keys).toHaveLength(4)
  })

  it.each([
    ['manca', undefined],
    ['non risponde', { limit: vi.fn(() => Promise.reject(new Error('binding non disponibile'))) }],
  ])('se il contatore delle raffiche %s la richiesta si ferma con 503', async (_, binding) => {
    const response = await call(createEnv({ BURST_LIMITER: binding }))
    expect(await errorOf(response)).toEqual([503, { error: 'unavailable' }])
    expect(response.headers.has('Retry-After')).toBe(true)
    expect(forwarded).toEqual([])
    expect(logs().map(({ reason }) => reason)).toEqual(['burst:unavailable'])
  })

  it('oltre il limite delle raffiche risponde 429 senza arrivare a Nuxt', async () => {
    const response = await call(createEnv({ BURST_LIMITER: burstLimiter(false) }))
    expect(await errorOf(response)).toEqual([429, { error: 'rate_limited' }])
    expect(response.headers.get('Retry-After')).toBe(String(limits.burst.periodSeconds))
    expect(forwarded).toEqual([])
  })

  it('senza CF-Connecting-IP non conta su una chiave comune: rifiuta', async () => {
    const env = createEnv()
    const response = await call(env, {
      headers: { 'CF-Connecting-IP': '', 'X-Forwarded-For': IP },
    })
    expect(response.status).toBe(429)
    expect(env.BURST_LIMITER.limit).not.toHaveBeenCalled()
    expect(forwarded).toEqual([])
  })

  it('origine e tipo di contenuto si controllano prima di contare e di leggere', async () => {
    const env = createEnv()
    const foreign = await call(env, { headers: { Origin: 'https://altro.example' } })
    expect(await errorOf(foreign)).toEqual([403, { error: 'invalid' }])
    const form = await call(env, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    })
    expect(await errorOf(form)).toEqual([415, { error: 'invalid' }])
    expect(env.BURST_LIMITER.limit).not.toHaveBeenCalled()
    expect(forwarded).toEqual([])
  })

  it('un body oltre il massimo viene rifiutato anche se la dimensione non è dichiarata', async () => {
    const { maxBodyBytes } = limits.request.endpoints['/api/contact']!
    const chunk = new Uint8Array(8192).fill(120)
    let sent = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += chunk.byteLength
        controller.enqueue(chunk)
      },
    })
    const response = await call(createEnv(), { body: stream })
    expect(await errorOf(response)).toEqual([413, { error: 'invalid' }])
    expect(forwarded).toEqual([])
    // La lettura si ferma subito dopo il massimo, non a fine stream (che qui non finisce mai)
    expect(sent).toBeLessThan(maxBodyBytes + 10 * chunk.byteLength)
  })

  it('con una configurazione non valida gli invii si fermano, il sito resta visibile', async () => {
    const env = createEnv({ ALTCHA_HMAC_KEY: undefined })
    expect(await errorOf(await call(env))).toEqual([503, { error: 'unavailable' }])
    expect(forwarded).toEqual([])
    expect(logs()).toContainEqual({ event: 'config_error', detail: 'ALTCHA_HMAC_KEY' })
    expect((await call(env, { method: 'GET', path: '/it' })).status).toBe(200)
  })

  it('con molte variabili sbagliate insieme i nomi restano tutti leggibili, su più righe', async () => {
    // In produzione le variabili TEST_* non sono ammesse: 30 nomi insieme superano i 300 caratteri
    const names = Array.from({ length: 30 }, (_, index) => `TEST_VARIABILE_DI_PROVA_${index}`)
    const forbidden = Object.fromEntries(names.map((name) => [name, 'x']))
    const production = { APP_ENV: 'production', EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'x' }
    const env = createEnv({ ...production, ...forbidden })
    expect((await call(env, { method: 'GET', path: '/it' })).status).toBe(200)
    const details = logs().flatMap(({ event, detail }) =>
      event === 'config_error' ? [detail!] : [],
    )
    expect(details.length).toBeGreaterThan(1)
    expect(details.join(',').split(',')).toEqual(names)
    for (const detail of details) expect(detail.length).toBeLessThanOrEqual(300)
  })

  it('nei log il percorso scelto da chi chiama compare solo se è un endpoint dichiarato', async () => {
    const headers = { Origin: 'https://altro.example' }
    await call(createEnv(), { path: '/api/mario.rossi@posta.test', headers })
    await call(createEnv(), { path: '/api/contact', headers })
    expect(logs().map(({ purpose }) => purpose)).toEqual(['altro', '/api/contact'])
    expect(JSON.stringify(logs())).not.toContain(IP)
  })
})

describe('raffiche sulle letture (readBurst)', () => {
  const PATTERN = '/api/prova-letture/**'
  const policy = {
    contentTypes: ['application/json' as const],
    maxBodyBytes: 1024,
    origin: 'same-site' as const,
    burstBinding: 'BURST_LIMITER',
  }
  const readBurst = { binding: 'PROVA_LETTURE', limit: 100, periodSeconds: 10 as const }
  const { endpoints } = limits.request
  beforeEach(() => {
    endpoints[PATTERN] = { ...policy, readBurst }
    return () => Reflect.deleteProperty(endpoints, PATTERN)
  })

  const read = (env: Record<string, unknown>, path = '/api/prova-letture/1', headers = {}) =>
    call(env, { method: 'GET', path, headers })

  it('conta GET e HEAD di chi lo dichiara, e nessun’altra lettura', async () => {
    const reads = burstLimiter()
    const env = createEnv({ PROVA_LETTURE: reads })
    for (const path of ['/api/prova-letture/1', '//api/prova%2Dletture/2/', '/api/altro', '/it']) {
      expect((await read(env, path)).status, path).toBe(200)
    }
    await call(env, { method: 'HEAD', path: '/api/prova-letture/3', body: null as never })
    const keys = reads.limit.mock.calls.map(([{ key }]) => key)
    expect(keys).toEqual(Array.from({ length: 3 }, () => `${IP}|GET ${PATTERN}`))
    expect(env.BURST_LIMITER.limit).not.toHaveBeenCalled()
    expect(forwarded).toHaveLength(5)
  })

  it('scrivere l’indirizzo in un altro modo non toglie il limite', async () => {
    const reads = burstLimiter()
    const env = createEnv({ PROVA_LETTURE: reads })
    // Tutte forme con cui il router arriva a un gestore sotto /api/prova-letture/
    const forms = ['%2F', '%2f%2F', '%252F', '/', '1%3Fa=1', '%20', '1%2F2']
    for (const form of forms) await read(env, `/api/prova-letture/${form}`)
    const keys = reads.limit.mock.calls.map(([{ key }]) => key)
    expect(keys).toEqual(forms.map(() => `${IP}|GET ${PATTERN}`))
  })

  it('le scritture dello stesso percorso restano sul loro contatore', async () => {
    const reads = burstLimiter(false)
    const env = createEnv({ PROVA_LETTURE: reads })
    expect((await call(env, { path: '/api/prova-letture/1' })).status).toBe(200)
    expect(reads.limit).not.toHaveBeenCalled()
    expect(env.BURST_LIMITER.limit).toHaveBeenCalledExactlyOnceWith({ key: `${IP}|${PATTERN}` })
  })

  it('oltre il limite risponde 429 con la sua attesa, senza arrivare a Nuxt', async () => {
    const response = await read(createEnv({ PROVA_LETTURE: burstLimiter(false) }))
    expect(await errorOf(response)).toEqual([429, { error: 'rate_limited' }])
    expect(response.headers.get('Retry-After')).toBe('10')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(forwarded).toEqual([])
    expect(logs()).toEqual([
      expect.objectContaining({ event: 'abuse_block', reason: 'burst', purpose: PATTERN }),
    ])
    expect(JSON.stringify(logs())).not.toContain(IP)
  })

  it('senza un contatore che risponde, o senza IP, la lettura si ferma', async () => {
    expect(await errorOf(await read(createEnv()))).toEqual([503, { error: 'unavailable' }])
    const reads = burstLimiter()
    const env = createEnv({ PROVA_LETTURE: reads })
    const anonymous = await read(env, undefined, { 'CF-Connecting-IP': '' })
    expect(anonymous.status).toBe(429)
    expect(reads.limit).not.toHaveBeenCalled()
    expect(forwarded).toEqual([])
  })
})

describe('ogni risposta', () => {
  it('le letture passano senza contare le raffiche', async () => {
    const env = createEnv()
    expect((await call(env, { method: 'GET', path: '/it' })).status).toBe(200)
    expect(env.BURST_LIMITER.limit).not.toHaveBeenCalled()
    expect(forwarded).toEqual([{ method: 'GET', path: '/it', body: '' }])
  })

  it('la risposta di un’API non si conserva, comunque sia scritto il suo indirizzo', async () => {
    // Il gestore di prova non dichiara nulla: `/api/%2F` per il router è `/api/:nome`
    for (const path of ['/api/prova', '/api/%2F', '/api/%2f%2F', '/api//', '//api/prova']) {
      const response = await call(createEnv(), { method: 'GET', path })
      expect(response.headers.get('Cache-Control'), path).toBe('no-store')
    }
    expect(
      (await call(createEnv(), { method: 'GET', path: '/altro' })).headers.has('Cache-Control'),
    ).toBe(false)
  })

  it('una sitemap che non esiste è un 404, senza passare da Nuxt', async () => {
    // Le sitemap sono file creati al build: il modulo, se interpellato, risponderebbe 500
    for (const method of ['GET', 'POST']) {
      const response = await call(createEnv(), { method, path: '/__sitemap__/inesistente.xml' })
      expect(response.status, method).toBe(404)
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'self'")
    }
    expect(forwarded).toEqual([])
  })

  it.each(['GET', 'POST'])(
    '%s: Nuxt non riceve il dominio scritto da chi chiama',
    async (method) => {
      const fetch = vi.spyOn(nitro, 'fetch')
      const headers = { 'X-Forwarded-Host': 'altro.example', 'Accept-Language': 'en' }
      expect((await call(createEnv(), { method, headers })).status).toBe(200)
      const [request] = fetch.mock.calls[0]!
      fetch.mockRestore()
      expect(request.headers.has('X-Forwarded-Host')).toBe(false)
      expect(request.headers.get('Accept-Language')).toBe('en')
    },
  )

  it('ha le intestazioni di sicurezza, anche quando la richiesta è rifiutata', async () => {
    const accepted = await call(createEnv())
    const rejected = await call(createEnv(), { headers: { Origin: 'https://altro.example' } })
    for (const response of [accepted, rejected]) {
      for (const [name, value] of Object.entries(securityHeaders)) {
        expect(response.headers.get(name), name).toBe(value)
      }
      expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'self'")
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false)
    }
  })

  it.each(['PROPFIND', 'OPTIONS'])(
    'rifiuta il metodo %s senza intestazioni CORS',
    async (method) => {
      const response = await call(createEnv(), { method })
      expect(await errorOf(response)).toEqual([405, { error: 'invalid' }])
      expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false)
      expect(forwarded).toEqual([])
    },
  )
})
