import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import challengeHandler from '../../../server/api/challenge.post.ts'
import {
  SUCCESS,
  defineProtectedHandler,
  type ProtectedContext,
} from '../../../server/utils/abuse/protected-handler.ts'
import type { QuotaWindow } from '../../../server/utils/abuse/quota-engine.ts'
import { AbuseRejection } from '../../../server/utils/abuse/rejection.ts'
import { readTestHooks } from '../../../server/utils/abuse/test-hooks.ts'
import type { Challenge } from 'altcha-lib/types'
import { solveAltcha } from '../../helpers/altcha.ts'
import { limits } from '../../helpers/site-server.ts'
import { createTestEnv, fakeNamespace, serve } from '../../helpers/worker.ts'

type Level = { min: number; max: number }

const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
const logs = () =>
  warn.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, string>)
beforeEach(() => {
  warn.mockClear()
  // Orologio fermo: gli orari attesi sono esatti, qualunque sia la velocità del computer
  vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] })
})
afterEach(() => void vi.useRealTimers())

const protect = (handler: (context: ProtectedContext) => Promise<unknown>, purpose = 'contact') =>
  defineProtectedHandler({ purpose, handler })

describe('ogni endpoint che modifica dati', () => {
  const files = ['server/api', 'server/routes'].flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => join(dir, file)),
  )

  it('passa dal modulo anti-abuso', () => {
    const unprotected = files
      .filter((file) => !/\.(?:get|head)\.ts$/.test(file))
      .filter((file) => !/export default defineProtectedHandler\(/.test(readFileSync(file, 'utf8')))
    expect(files.length).toBeGreaterThan(0)
    expect(unprotected).toEqual([])
  })
})

describe('defineProtectedHandler', () => {
  it('traduce i blocchi in risposte generiche e registra il motivo senza dati personali', async () => {
    const cases = [
      { response: 'invalid', status: 400, body: { error: 'invalid' }, retry: null },
      { response: 'rate_limited', status: 429, body: { error: 'rate_limited' }, retry: '42' },
      { response: 'unavailable', status: 503, body: { error: 'unavailable' }, retry: '42' },
      { response: 'fake_success', status: 200, body: SUCCESS, retry: null },
    ] as const
    for (const { response, status, body, retry } of cases) {
      warn.mockClear()
      const retryAfter = retry ? 42 : undefined
      const handler = protect(() =>
        Promise.reject(new AbuseRejection('controllo-interno', response, retryAfter)),
      )
      const reply = await serve(handler).post()
      expect(reply).toMatchObject({ status, body })
      expect(reply.headers.get('Retry-After')).toBe(retry)
      expect(logs()).toEqual([
        {
          event: 'abuse_block',
          reason: 'controllo-interno',
          purpose: 'contact',
          ip: expect.stringMatching(/^[0-9a-f]{16}$/) as string,
        },
      ])
    }
  })

  it('le risposte di errore non restano in nessuna cache', async () => {
    for (const response of ['invalid', 'rate_limited', 'unavailable'] as const) {
      const handler = protect(() => Promise.reject(new AbuseRejection('controllo', response)))
      const reply = await serve(handler).post()
      expect(reply.headers.get('Cache-Control'), response).toBe('no-store')
    }
  })

  it('due blocchi diversi danno la stessa risposta: né il body né le intestazioni dicono quale', async () => {
    const blocked = (reason: string) =>
      serve(protect(() => Promise.reject(new AbuseRejection(reason, 'invalid')))).post()
    const [altcha, content] = [await blocked('altcha:signature'), await blocked('content:email')]
    expect(altcha.body).toEqual({ error: 'invalid' })
    expect(content.body).toEqual(altcha.body)
    expect([...content.headers]).toEqual([...altcha.headers])
    expect(JSON.stringify([...altcha.headers])).not.toMatch(/altcha|signature/)
  })

  it('un successo finto è identico a uno vero', async () => {
    const real = await serve(protect(() => Promise.resolve(SUCCESS))).post()
    const fake = await serve(
      protect(() => Promise.reject(new AbuseRejection('honeypot', 'fake_success'))),
    ).post()
    expect(fake.status).toBe(real.status)
    expect(fake.body).toEqual(real.body)
    expect([...fake.headers]).toEqual([...real.headers])
  })

  it('senza CF-Connecting-IP la richiesta viene rifiutata, non contata su una chiave comune', async () => {
    const handler = vi.fn()
    const { status } = await serve(protect(handler)).post({
      ip: null,
      headers: { 'X-Forwarded-For': '203.0.113.7' },
    })
    expect(status).toBe(429)
    expect(handler).not.toHaveBeenCalled()
  })

  it('con una configurazione non valida o un binding mancante risponde 503', async () => {
    const handler = vi.fn()
    const invalid = createTestEnv({ ALTCHA_HMAC_KEY: 'corta' })
    expect((await serve(protect(handler), invalid).post()).status).toBe(503)
    expect(logs()[0]).toMatchObject({ event: 'config_error', detail: 'ALTCHA_HMAC_KEY' })
    expect(handler).not.toHaveBeenCalled()

    const consume = protect(({ guard }) => guard.enforceQuota('contactPerIp', guard.ip))
    const unbound = createTestEnv({
      LIMITER: fakeNamespace(() => {
        throw new Error('Durable Object assente')
      }).namespace,
    })
    const reply = await serve(consume, unbound).post()
    expect(reply.status).toBe(503)
    expect(reply.headers.has('Retry-After')).toBe(true)
  })

  it('con molte variabili sbagliate insieme i nomi restano tutti leggibili, su più righe', async () => {
    // In produzione le variabili TEST_* non sono ammesse: 30 nomi insieme superano i 300 caratteri
    const names = Array.from({ length: 30 }, (_, index) => `TEST_VARIABILE_DI_PROVA_${index}`)
    const forbidden = Object.fromEntries(names.map((name) => [name, 'x']))
    const production = { APP_ENV: 'production', EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'x' }
    const env = createTestEnv({ ...production, TEST_HOOKS: undefined, ...forbidden })
    expect((await serve(protect(vi.fn()), env).post()).status).toBe(503)
    expect(logs().length).toBeGreaterThan(1)
    for (const line of logs()) {
      expect(line).toMatchObject({ event: 'config_error', purpose: 'contact' })
      expect(line.detail!.length).toBeLessThanOrEqual(300)
    }
    expect(
      logs()
        .map(({ detail }) => detail)
        .join(',')
        .split(','),
    ).toEqual(names)
  })

  it('fuori dal locale apre i contatori nella giurisdizione UE, in locale no', async () => {
    const consume = protect(async ({ guard }) => {
      await guard.enforceQuota('contactPerIp', guard.ip)
      return SUCCESS
    })
    const remote = { EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'x', TEST_HOOKS: undefined }
    for (const [overrides, expected] of [
      [{ ...remote, APP_ENV: 'production' }, ['eu']],
      [{ ...remote, APP_ENV: 'preview' }, ['eu']],
      // Ambiente mancante o sconosciuto: vale produzione
      [{ ...remote, APP_ENV: undefined }, ['eu']],
      [{ ...remote, APP_ENV: 'staging' }, ['eu']],
      [{ APP_ENV: 'development' }, []],
    ] as const) {
      const { namespace, calls } = fakeNamespace()
      const reply = await serve(consume, createTestEnv({ ...overrides, LIMITER: namespace })).post()
      expect(reply.status, String(overrides.APP_ENV)).toBe(200)
      expect(calls.jurisdiction, String(overrides.APP_ENV)).toEqual(expected)
    }
  })

  it('un body non valido riceve 400 e nel log compaiono solo i nomi dei campi', async () => {
    const schema = z.strictObject({ email: z.email() })
    const app = serve(protect(({ readJson }) => readJson(schema)))
    expect((await app.post({ body: '{' })).status).toBe(400)
    expect((await app.post({ body: { email: 'mario rossi' } })).status).toBe(400)
    expect(logs().map(({ reason }) => reason)).toEqual(['body:format', 'body:email'])
    expect(JSON.stringify(logs())).not.toContain('mario')
  })
})

describe('form classici (application/x-www-form-urlencoded)', () => {
  const schema = z.strictObject({ code: z.string().min(1), state: z.string() })
  const app = () => serve(protect(({ readForm }) => readForm(schema)))
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' }

  it('i campi arrivano decodificati e controllati dallo schema', async () => {
    const reply = await app().post({ headers, body: 'code=a%2Bb+c&state=%C3%A8' })
    expect(reply).toMatchObject({ status: 200, body: { code: 'a+b c', state: 'è' } })
  })

  it.each([
    ['campo mancante', 'code=a'],
    ['campo in più', 'code=a&state=b&altro=c'],
    ['campo ripetuto', 'code=a&state=b&state=c'],
    ['vuoto', ''],
  ])('rifiuta: %s', async (_, body) => {
    expect((await app().post({ headers, body })).status).toBe(400)
  })
})

describe('esiti interni', () => {
  it('chi chiama sa quale limite è scattato e può rispondere in modo diverso', async () => {
    // Come farà la web app: 429 se è l'IP a esagerare, successo finto se è il destinatario
    const handler = protect(async ({ guard }) => {
      await guard.enforceQuota('challengePerIp', guard.ip)
      const recipient = await guard.consume('autoReplyPerRecipient', { email: 'a@x.it' })
      return { recipient: recipient.allowed }
    })
    const app = serve(handler)
    expect((await app.post({ ip: '203.0.113.1' })).body).toEqual({ recipient: true })
    expect((await app.post({ ip: '203.0.113.2' })).body).toEqual({ recipient: false })
  })

  it('le quote per IP seguono CF-Connecting-IP, non le intestazioni falsificabili', async () => {
    const app = serve(protect(({ guard }) => guard.enforceQuota('contactPerIp', guard.ip)))
    const attempt = (ip: string, forged: string) =>
      app.post({ ip, headers: { 'X-Forwarded-For': forged } }).then(({ status }) => status)
    for (let index = 0; index < 3; index++) {
      expect(await attempt('2001:db8:1:2::1', `198.51.100.${index}`)).not.toBe(429)
    }
    expect(await attempt('2001:db8:1:2::1', '198.51.100.9')).toBe(429)
    expect(await attempt('2001:db8:1:2:ffff::9', '198.51.100.10')).toBe(429)
    expect(await attempt('2001:db8:1:3::1', '198.51.100.9')).not.toBe(429)
  })

  it('una quota con più finestre le rispetta tutte: 3 ogni 10 minuti e 10 al giorno', async () => {
    const app = serve(protect(({ guard }) => guard.enforceQuota('contactPerIp', guard.ip)))
    const [short, daily] = limits.quotas.contactPerIp.windows as [QuotaWindow, QuotaWindow]
    // Un invio ogni finestra breve più un minuto: quella breve non scatta mai
    const step = (short.seconds + 60) * 1000
    const attempt = (index: number) =>
      app.post({ ip: '203.0.113.90', headers: { 'x-test-clock-offset': String(index * step) } })
    for (let index = 0; index < daily.limit; index++) {
      expect((await attempt(index)).status, `invio ${index + 1}`).not.toBe(429)
    }
    const blocked = await attempt(daily.limit)
    expect(blocked.status).toBe(429)
    // Si riparte quando il primo invio esce dalla finestra di un giorno
    const expected = daily.seconds - (daily.limit * step) / 1000
    expect(blocked.headers.get('Retry-After')).toBe(String(expected))
  })

  it('una finestra a cavallo della mezzanotte UTC non riparte da zero', async () => {
    const app = serve(protect(({ guard }) => guard.enforceQuota('contactPerIp', guard.ip)))
    const day = 86_400_000
    const midnight = (Math.floor(Date.now() / day) + 1) * day
    const attempt = (at: number) =>
      app
        .post({ headers: { 'x-test-clock-offset': String(at - Date.now()) } })
        .then(({ status }) => status)
    for (let index = 0; index < 3; index++) {
      expect(await attempt(midnight - 60_000)).not.toBe(429)
    }
    expect(await attempt(midnight + 60_000)).toBe(429)
    expect(await attempt(midnight + 3_600_000)).not.toBe(429)
  })

  it('l’orologio di prova sposta le finestre solo con gli agganci attivi', async () => {
    const handler = protect(async ({ guard }) => ({ now: guard.now() }))
    const headers = { 'x-test-clock-offset': '86400000' }
    const time = async (env: Record<string, unknown>) =>
      ((await serve(handler, env).post({ headers })).body as { now: number }).now - Date.now()
    expect(await time(createTestEnv())).toBe(86_400_000)
    expect(await time(createTestEnv({ TEST_HOOKS: undefined }))).toBe(0)
    const production = {
      APP_ENV: 'production',
      EMAIL_PROVIDER: 'brevo',
      BREVO_API_KEY: 'x',
      TEST_HOOKS: undefined,
    }
    expect(await time(createTestEnv(production))).toBe(0)
  })
})

describe('agganci dei test', () => {
  const headers = new Headers({
    'x-test-clock-offset': '3600000',
    'x-test-fault': 'quota-store',
    'x-test-time-limit-factor': '5',
  })

  it.each(['production', 'preview'] as const)(
    'in %s orologio e guasti simulati restano spenti anche con TEST_HOOKS=true',
    (appEnv) => {
      const hooks = readTestHooks({ APP_ENV: appEnv, TEST_HOOKS: 'true' }, headers)
      expect(hooks.fault).toBeNull()
      expect(hooks.now() - Date.now()).toBe(0)
      expect(hooks.timeLimitFactor).toBe(1)
    },
  )

  it('in locale valgono solo con TEST_HOOKS=true', () => {
    const local = { APP_ENV: 'development' } as const
    const inactive = readTestHooks({ ...local, TEST_HOOKS: undefined }, headers)
    expect(inactive).toMatchObject({ fault: null, timeLimitFactor: 1 })
    const active = readTestHooks({ ...local, TEST_HOOKS: 'true' }, headers)
    expect(active.fault).toBe('quota-store')
    expect(active.now() - Date.now()).toBe(3_600_000)
    expect(active.timeLimitFactor).toBe(5)
  })

  const timeLimitFactor = (value: string) => {
    const env = { APP_ENV: 'development', TEST_HOOKS: 'true' } as const
    return readTestHooks(env, new Headers({ 'x-test-time-limit-factor': value })).timeLimitFactor
  }

  it.each(['', '0', '0.5', '-5', 'x', 'Infinity'])(
    'i limiti di tempo si possono solo allungare: "%s" vale 1',
    (value) => expect(timeLimitFactor(value)).toBe(1),
  )

  // Oltre, il limite arriverebbe dopo la fine del guasto simulato o farebbe traboccare i timer
  it.each(['10.5', '61', '2147484', '1e300'])('e non più di 10 volte: "%s" vale 1', (value) =>
    expect(timeLimitFactor(value)).toBe(1),
  )

  it('10 volte è ancora ammesso', () => expect(timeLimitFactor('10')).toBe(10))
})

describe('archivio delle quote che non risponde', () => {
  const { timeoutMs } = limits.quotaStore

  it.each([
    ['il limite di site/limits.ts', {}, timeoutMs],
    ['il limite allungato dai test', { 'x-test-time-limit-factor': '5' }, timeoutMs * 5],
    // Il guasto simulato dura 60 secondi: con un limite più lungo non finirebbe più in 503
    [
      'il limite di site/limits.ts, se un test chiede di allungarlo troppo',
      { 'x-test-time-limit-factor': '61' },
      timeoutMs,
    ],
  ])('503 esattamente dopo %s, non prima né dopo', async (_, headers, expected) => {
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const app = serve(protect(({ guard }) => guard.enforceQuota('contactPerIp', guard.ip)))
    const reply = app.post({ headers: { 'x-test-fault': 'quota-timeout', ...headers } })
    // Il conto parte dopo il calcolo dell'HMAC, che usa Web Crypto e quindi non i timer finti
    while (vi.getTimerCount() === 0) await new Promise((resolve) => setImmediate(resolve))
    // Due timer in attesa: il guasto simulato, che dura 60 secondi, e il limite
    await vi.advanceTimersByTimeAsync(expected - 1)
    expect(vi.getTimerCount()).toBe(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(vi.getTimerCount()).toBe(1)
    expect((await reply).status).toBe(503)
    expect(logs()).toEqual([{ event: 'quota_store_error', purpose: 'contact', detail: 'timeout' }])
  })

  it('in produzione nessuna intestazione allunga il limite', async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    // Qui i guasti simulati non esistono: è l'archivio a non rispondere mai
    const { namespace } = fakeNamespace(() => new Promise<never>(() => undefined))
    const production = {
      APP_ENV: 'production',
      EMAIL_PROVIDER: 'brevo',
      BREVO_API_KEY: 'x',
      TEST_HOOKS: undefined,
      LIMITER: namespace,
    }
    const handler = protect(({ guard }) => guard.enforceQuota('contactPerIp', guard.ip))
    const reply = serve(handler, createTestEnv(production)).post({
      headers: { 'x-test-time-limit-factor': '5' },
    })
    while (vi.getTimerCount() === 0) await new Promise((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(timeoutMs - 1)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(vi.getTimerCount()).toBe(0)
    expect((await reply).status).toBe(503)
    expect(logs()).toEqual([{ event: 'quota_store_error', purpose: 'contact', detail: 'timeout' }])
  })
})

describe('challenge ALTCHA', () => {
  const verify = protect(async ({ guard, readJson }) => {
    const { altcha } = await readJson(z.object({ altcha: z.string().optional() }))
    await guard.enforceAltcha(altcha)
    return SUCCESS
  })

  async function solve(env: Record<string, unknown>) {
    const { body } = await serve(challengeHandler, env).post({ body: { purpose: 'contact' } })
    return solveAltcha((body as { challenge: Challenge }).challenge)
  }

  it('una soluzione vale una volta sola, anche con richieste contemporanee', async () => {
    const env = createTestEnv()
    const altcha = await solve(env)
    const app = serve(verify, env)
    const replies = await Promise.all(
      Array.from({ length: 5 }, () => app.post({ body: { altcha } })),
    )
    expect(replies.map(({ status }) => status).sort()).toEqual([200, 400, 400, 400, 400])
    expect(logs().map(({ reason }) => reason)).toEqual(Array(4).fill('altcha:replay'))
  })

  it('resta usata finché la challenge vale, non solo per qualche istante', async () => {
    const env = createTestEnv()
    const altcha = await solve(env)
    const app = serve(verify, env)
    expect((await app.post({ body: { altcha } })).status).toBe(200)
    // Un minuto dopo la challenge non è ancora scaduta: la stessa soluzione non deve valere di nuovo
    const later = { 'x-test-clock-offset': '60000' }
    expect((await app.post({ body: { altcha }, headers: later })).status).toBe(400)
    expect(logs().map(({ reason }) => reason)).toEqual(['altcha:replay'])
  })

  it('il token del form non si accetta da solo: serve la soluzione arrivata con lui', async () => {
    const tokenOnly = protect(async ({ guard, readJson }) => {
      const { formToken } = await readJson(z.object({ formToken: z.string() }))
      await guard.enforceFormToken(formToken)
      return SUCCESS
    })
    const env = createTestEnv()
    const { body } = await serve(challengeHandler, env).post({ body: { purpose: 'contact' } })
    const { formToken } = body as { formToken: string }
    const reply = await serve(tokenOnly, env).post({
      body: { formToken },
      headers: { 'x-test-clock-offset': '5000' },
    })
    expect(reply).toMatchObject({ status: 400, body: { error: 'invalid' } })
    expect(logs().map(({ reason }) => reason)).toEqual(['form:no_altcha'])
  })

  it('oltre 30 richieste in 10 minuti dallo stesso IP risponde 429', async () => {
    const app = serve(challengeHandler)
    const request = () => app.post({ body: { purpose: 'contact' } }).then(({ status }) => status)
    const statuses = await Promise.all(Array.from({ length: 31 }, request))
    expect(statuses.filter((status) => status === 200)).toHaveLength(30)
    expect(statuses.filter((status) => status === 429)).toHaveLength(1)
  })

  /** Tentativi necessari per risolvere la challenge ricevuta: è la difficoltà vera, non dichiarata. */
  async function difficulty(app: ReturnType<typeof serve>, ip: string) {
    const { status, body } = await app.post({ ip, body: { purpose: 'contact' } })
    expect(status).toBe(200)
    const payload = JSON.parse(
      atob(await solveAltcha((body as { challenge: Challenge }).challenge)),
    )
    return (payload as { solution: { counter: number } }).solution.counter
  }
  const requestMany = async (
    count: number,
    app: ReturnType<typeof serve>,
    ip: (n: number) => string,
  ) => {
    for (let index = 0; index < count; index++) {
      const { status } = await app.post({ ip: ip(index), body: { purpose: 'contact' } })
      expect(status).toBe(200)
    }
  }
  const [normal, suspicious, highest] = limits.altcha.levels as [Level, Level, Level]
  const expectLevel = (counter: number, { min, max }: Level) => {
    expect(counter).toBeGreaterThanOrEqual(min)
    expect(counter).toBeLessThanOrEqual(max)
  }

  it('diventa più difficile quando lo stesso IP ne chiede molte', async () => {
    const app = serve(challengeHandler)
    const ip = '203.0.113.60'
    expectLevel(await difficulty(app, ip), normal)
    await requestMany(4, app, () => ip)
    // Sesta richiesta: oltre la prima soglia (5)
    expectLevel(await difficulty(app, ip), suspicious)
    await requestMany(9, app, () => ip)
    // Sedicesima: oltre la seconda (15)
    expectLevel(await difficulty(app, ip), highest)
    // Gli altri non ne risentono
    expectLevel(await difficulty(app, '203.0.113.61'), normal)
  })

  it('diventa più difficile per tutti quando le richieste arrivano da molti IP', async () => {
    const app = serve(challengeHandler)
    const ip = (index: number) => `198.51.${100 + Math.floor(index / 250)}.${index % 250}`
    await requestMany(59, app, ip)
    expectLevel(await difficulty(app, '203.0.113.70'), normal)
    expectLevel(await difficulty(app, '203.0.113.71'), suspicious)
    await requestMany(239, app, (index) => ip(index + 500))
    expectLevel(await difficulty(app, '203.0.113.72'), highest)
  })

  it('rifiuta uno scopo non dichiarato in site/limits.ts', async () => {
    const reply = await serve(challengeHandler).post({ body: { purpose: 'altro' } })
    expect(reply).toMatchObject({ status: 400, body: { error: 'invalid' } })
  })
})
