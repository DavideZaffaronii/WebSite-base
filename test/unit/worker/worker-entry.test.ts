/** Ingresso del Worker: i controlli fatti prima che la richiesta arrivi a Nuxt. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hashForLog } from '../../../server/utils/abuse/log.ts'
import { UNDECLARED_ENDPOINT } from '../../../server/utils/abuse/request-guard.ts'
import worker from '../../../server/worker-entry.ts'
import nitro, { forwarded } from '../../helpers/preset-entry.ts'
import { limits, securityHeaders, site } from '../../helpers/site-server.ts'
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
/** Ciò che un browser manda quando apre una pagina */
const BROWSER = { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }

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

  it('nei log l’IP c’è solo come impronta del giorno, fatta con LOG_HMAC_KEY', async () => {
    await call(createEnv(), { headers: { Origin: 'https://altro.example' } })
    const fingerprint = await hashForLog(TEST_SECRETS.LOG_HMAC_KEY, IP, Date.now())
    expect(logs()).toEqual([expect.objectContaining({ event: 'abuse_block', ip: fingerprint })])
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

  it('risponde in JSON anche a chi chiede una pagina, qualunque percorso abbia la regola', async () => {
    const PAGE = '/it/prova-pagina'
    endpoints[PAGE] = { ...policy, readBurst }
    try {
      const env = createEnv({ PROVA_LETTURE: burstLimiter(false) })
      for (const path of ['/api/prova-letture/1', PAGE]) {
        const response = await read(env, path, BROWSER)
        expect(response.headers.get('Content-Type'), path).toContain('application/json')
        expect(await errorOf(response), path).toEqual([429, { error: 'rate_limited' }])
      }
    } finally {
      Reflect.deleteProperty(endpoints, PAGE)
    }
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

describe('raffiche sulle letture di un gruppo di pagine (request.pages)', () => {
  const readBurst = { binding: 'PROVA_PAGINE', limit: 60, periodSeconds: 10 as const }
  const NAME = 'GET pages:prova'
  const { pages, endpoints } = limits.request
  beforeEach(() => {
    pages.prova = { paths: ['/prova-area', '/prova-area/**'], readBurst }
    return () => Reflect.deleteProperty(pages, 'prova')
  })

  const read = (env: Record<string, unknown>, path = '/it/prova-area', headers = {}) =>
    call(env, { method: 'GET', path, headers })

  it('conta le pagine del gruppo in ogni lingua su un contatore solo, e nessun’altra lettura', async () => {
    const counter = burstLimiter()
    const env = createEnv({ PROVA_PAGINE: counter })
    const inGroup = ['/it/prova-area', '/en/prova-area/dettaglio', '/prova-area/x']
    const spelled = ['//it/prova%2Darea/', '/it/prova-area%3Fa=1']
    const others = ['/it', '/it/prova-areale', '/api/prova-area', '/fr/prova-area']
    for (const path of [...inGroup, ...spelled, ...others]) {
      expect((await read(env, path)).status, path).toBe(200)
    }
    await call(env, { method: 'HEAD', path: '/en/prova-area', body: null as never })
    const keys = counter.limit.mock.calls.map(([{ key }]) => key)
    expect(keys).toEqual(Array.from({ length: 6 }, () => `${IP}|${NAME}`))
    expect(env.BURST_LIMITER.limit).not.toHaveBeenCalled()
    expect(forwarded).toHaveLength(10)
  })

  it('oltre il limite risponde 429 con la sua attesa, senza arrivare a Nuxt', async () => {
    const response = await read(createEnv({ PROVA_PAGINE: burstLimiter(false) }))
    expect(await errorOf(response)).toEqual([429, { error: 'rate_limited' }])
    expect(response.headers.get('Retry-After')).toBe('10')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'self'")
    expect(forwarded).toEqual([])
    expect(logs()).toEqual([
      expect.objectContaining({ event: 'abuse_block', reason: 'burst', purpose: 'pages:prova' }),
    ])
    expect(JSON.stringify(logs())).not.toContain(IP)
  })

  it('chi apre la pagina nel browser vede una pagina, nella lingua dell’indirizzo', async () => {
    const env = createEnv({ PROVA_PAGINE: burstLimiter(false) })
    const pageOf = async (path: string) => {
      const response = await read(env, path, BROWSER)
      expect(response.status, path).toBe(429)
      expect(response.headers.get('Content-Type'), path).toBe('text/html; charset=utf-8')
      expect(response.headers.get('Retry-After'), path).toBe('10')
      expect(response.headers.get('Cache-Control'), path).toBe('no-store')
      // La CSP del sito, senza hash: la pagina non ha script né stile
      const csp = response.headers.get('Content-Security-Policy')
      expect(csp, path).toContain("default-src 'self'")
      expect(csp, path).not.toContain('sha256-')
      return response.text()
    }
    const italian = await pageOf('/it/prova-area')
    expect(italian).toMatch(/^<!doctype html>\n<html lang="it">/)
    expect(italian).toContain('<title>Troppe richieste</title>')
    const english = await pageOf('/en/prova-area/dettaglio')
    expect(english).toMatch(/^<!doctype html>\n<html lang="en">/)
    expect(english).toContain('<title>Too many requests</title>')
    // Senza una lingua nell'indirizzo vale quella predefinita del sito
    expect(site.defaultLocale).toBe('it')
    expect(await pageOf('/prova-area/x')).toBe(italian)
    // Niente di ciò che scrive chi chiama finisce nella pagina
    expect(await pageOf('/it/prova-area/%3Cb%3Ex%3C%2Fb%3E?q=%3Cb%3E')).toBe(italian)
    expect(await pageOf('//en/prova%2Darea/')).toBe(english)
    expect(forwarded).toEqual([])
    expect(logs().map(({ reason, purpose }) => `${reason} ${purpose}`)).toEqual(
      Array.from({ length: 5 }, () => 'burst pages:prova'),
    )
  })

  it('chi non chiede una pagina riceve il JSON di ogni altro limite', async () => {
    const env = createEnv({ PROVA_PAGINE: burstLimiter(false) })
    const others = [undefined, '*/*', 'application/json', 'text/plain, text/htmlx', 'text/html-x']
    for (const Accept of others) {
      const response = await read(env, undefined, Accept === undefined ? {} : { Accept })
      expect(response.headers.get('Content-Type'), Accept).toContain('application/json')
      expect(await errorOf(response), Accept).toEqual([429, { error: 'rate_limited' }])
    }
    // Scritto in un altro modo è sempre `text/html`
    for (const Accept of ['TEXT/HTML', 'application/json, text/html ;q=0.9']) {
      const response = await read(env, undefined, { Accept })
      expect(response.headers.get('Content-Type'), Accept).toBe('text/html; charset=utf-8')
    }
  })

  it('un percorso /api/ dentro un gruppo risponde sempre in JSON', async () => {
    pages.prova = { paths: ['/api/prova-area/**'], readBurst }
    const env = createEnv({ PROVA_PAGINE: burstLimiter(false) })
    for (const path of ['/api/prova-area/1', '//api/prova-area/1', '/api/prova-area/%2F']) {
      const response = await read(env, path, BROWSER)
      expect(await errorOf(response), path).toEqual([429, { error: 'rate_limited' }])
    }
  })

  it('la regola di un endpoint viene prima: una lettura si conta una volta sola', async () => {
    const PATTERN = '/prova-area/dati/**'
    endpoints[PATTERN] = {
      contentTypes: ['application/json'],
      maxBodyBytes: 1024,
      origin: 'same-site',
      burstBinding: 'BURST_LIMITER',
      readBurst: { binding: 'PROVA_LETTURE', limit: 100, periodSeconds: 10 },
    }
    const [counter, reads] = [burstLimiter(), burstLimiter()]
    try {
      await read(createEnv({ PROVA_PAGINE: counter, PROVA_LETTURE: reads }), '/prova-area/dati/1')
    } finally {
      Reflect.deleteProperty(endpoints, PATTERN)
    }
    expect(reads.limit).toHaveBeenCalledExactlyOnceWith({ key: `${IP}|GET ${PATTERN}` })
    expect(counter.limit).not.toHaveBeenCalled()
  })

  it('una pagina non accetta scritture: Nuxt la renderebbe lo stesso, fuori dal conto', async () => {
    const counter = burstLimiter()
    const env = createEnv({ PROVA_PAGINE: counter })
    const forms = ['/it/prova-area', '/en/prova-area/dettaglio', '//it/prova%2Darea/']
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      for (const path of forms) {
        const response = await call(env, { method, path })
        expect(await errorOf(response), `${method} ${path}`).toEqual([405, { error: 'invalid' }])
        expect(response.headers.get('Allow')).toBe('GET, HEAD')
        expect(response.headers.get('Cache-Control')).toBe('no-store')
        expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'self'")
      }
    }
    expect(forwarded).toEqual([])
    expect(counter.limit).not.toHaveBeenCalled()
    expect(env.BURST_LIMITER.limit).not.toHaveBeenCalled()
    expect(new Set(logs().map(({ reason, purpose }) => `${reason} ${purpose}`))).toEqual(
      new Set(['request:method pages:prova']),
    )
  })

  it('lì sotto le API e gli endpoint dichiarati ricevono ancora scritture, come ogni altro percorso', async () => {
    pages.prova = { paths: ['/prova-area/**', '/api/prova-area/**'], readBurst }
    const PATTERN = '/prova-area/invio'
    endpoints[PATTERN] = limits.request.defaults
    const env = createEnv()
    const sent = [PATTERN, `${PATTERN}/`, '/api/prova-area/1', '/it/prova-area', '/it/altro']
    try {
      for (const path of sent) expect((await call(env, { path })).status, path).toBe(200)
      // Forme che il router non porta a quel gestore: le renderebbe una pagina
      for (const path of ['/prova-area//invio', '/prova-area/%2Finvio', `/${PATTERN}`]) {
        expect((await call(env, { path })).status, path).toBe(405)
      }
    } finally {
      Reflect.deleteProperty(endpoints, PATTERN)
    }
    expect(env.BURST_LIMITER.limit.mock.calls.map(([{ key }]) => key)).toEqual(
      [PATTERN, PATTERN, ...Array.from({ length: 3 }, () => UNDECLARED_ENDPOINT)].map(
        (name) => `${IP}|${name}`,
      ),
    )
  })

  it('senza un contatore che risponde, o senza IP, la pagina non si apre', async () => {
    expect(await errorOf(await read(createEnv()))).toEqual([503, { error: 'unavailable' }])
    const counter = burstLimiter()
    const anonymous = await read(createEnv({ PROVA_PAGINE: counter }), undefined, {
      'CF-Connecting-IP': '',
    })
    expect(anonymous.status).toBe(429)
    expect(counter.limit).not.toHaveBeenCalled()
    expect(forwarded).toEqual([])
  })

  it('anche questi rifiuti sono una pagina per chi la chiede', async () => {
    const unavailable = await read(createEnv(), '/en/prova-area', BROWSER)
    expect(unavailable.status).toBe(503)
    expect(unavailable.headers.get('Retry-After')).toBe('60')
    expect(unavailable.headers.get('Cache-Control')).toBe('no-store')
    expect(await unavailable.text()).toContain('<title>Service unavailable</title>')
    const anonymous = await read(createEnv({ PROVA_PAGINE: burstLimiter() }), undefined, {
      ...BROWSER,
      'CF-Connecting-IP': '',
    })
    expect(anonymous.status).toBe(429)
    expect(await anonymous.text()).toContain('<title>Troppe richieste</title>')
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
    // Un redirect con una cache dichiarata: fuori dalle API resta com'è, quindi il valore dice se
    // l'indirizzo è stato riconosciuto. `/api/%2F` per il router è `/api/:nome`
    const declared = 'public, max-age=60'
    const moved = async (path: string) => {
      vi.spyOn(nitro, 'fetch').mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { Location: '/it', 'Cache-Control': declared },
        }),
      )
      const response = await call(createEnv(), { method: 'GET', path })
      expect(response.status, path).toBe(302)
      return response.headers.get('Cache-Control')
    }
    for (const path of ['/api/prova', '/api/%2F', '/api/%2f%2F', '/api//', '//api/prova']) {
      expect(await moved(path), path).toBe('no-store')
    }
    expect(await moved('/altro')).toBe(declared)
  })

  it('ciò che non dichiara una cache non si conserva, anche fuori dalle API', async () => {
    // Il gestore di prova risponde con un JSON e non dichiara nulla
    for (const path of ['/api/prova', '/altro']) {
      const response = await call(createEnv(), { method: 'GET', path })
      expect(response.headers.get('Cache-Control'), path).toBe('no-store')
    }
  })

  it('una sitemap che non esiste è un 404, senza passare da Nuxt', async () => {
    // Le sitemap sono file creati al build: il modulo, se interpellato, risponderebbe 500
    const cases = ['GET', 'POST'].flatMap((method) =>
      // Anche con le barre doppie, che Cloudflare può unire prima del Worker
      ['/__sitemap__/inesistente.xml', '//__sitemap__/inesistente.xml'].map((path) => ({
        method,
        path,
      })),
    )
    for (const { method, path } of cases) {
      const response = await call(createEnv(), { method, path })
      expect(response.status, `${method} ${path}`).toBe(404)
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
