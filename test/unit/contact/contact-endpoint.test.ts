import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../server/api/contact.post.ts'
import { contactClient, fakeNetwork } from '../../helpers/contact.ts'
import { company, limits, site } from '../../helpers/site-server.ts'
import { openDevQuotas } from '../../../server/utils/abuse/dev-quotas.ts'
import type { OpenQuotaObject, QuotaObject } from '../../../server/utils/abuse/quota-store.ts'
import { fakeNamespace } from '../../helpers/worker.ts'

const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
const logText = () => warn.mock.calls.flat().join('\n')
const reasons = () =>
  warn.mock.calls.map(([line]) => {
    const { event, reason, detail } = JSON.parse(String(line)) as Record<string, string>
    return reason ?? `${event}:${detail}`
  })

let network: ReturnType<typeof fakeNetwork>
beforeEach(() => {
  network = fakeNetwork()
  warn.mockClear()
  // Orologio fermo: risolvere una prova ALTCHA richiede secondi su un computer lento, e quel tempo si
  // sommerebbe a `offsetMs` facendo sembrare lento un invio immediato
  vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] })
})
afterEach(() => void vi.useRealTimers())
afterAll(() => vi.unstubAllGlobals())

const DAY = 86_400_000
const OK = { status: 200, body: { ok: true } }
const INVALID = { status: 400, body: { error: 'invalid' } }
const LIMITED = { status: 429, body: { error: 'rate_limited' } }
const UNAVAILABLE = { status: 503, body: { error: 'unavailable' } }

describe('invio valido', () => {
  it('manda la notifica al destinatario configurato, con Reply-To di chi scrive', async () => {
    const { submit } = contactClient(handler)
    expect(await submit({ contact: { phone: '333 1234567', marketing: true } })).toMatchObject(OK)
    expect(network.sent).toHaveLength(1)
    const [email] = network.sent
    expect(email).toMatchObject({
      From: { Name: site.email.sender.name, Email: site.email.sender.address },
      To: [{ Email: company.email }],
      ReplyTo: [{ Email: 'anna@posta.test' }],
      Subject: 'Nuovo messaggio dal sito',
    })
    expect(email!.Text).toContain('+393331234567')
    expect(email!.Text).toMatch(/Consenso marketing: sì, il \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}/)
    expect(network.dnsQueries).toHaveLength(1)
    expect(network.dnsQueries[0]).not.toContain('anna')
    expect(warn).not.toHaveBeenCalled()
  })

  it('il contenuto resta testo: HTML escapato, oggetto fisso', async () => {
    const { submit } = contactClient(handler)
    await submit({
      contact: { name: '<b>Anna</b>', message: 'Ciao <img src=x onerror=alert(1)>\n"a" & b' },
    })
    const { HTML, Subject } = network.sent[0]!
    expect(HTML).not.toMatch(/<img|<b>/)
    expect(HTML).toContain('&lt;img src=x onerror=alert(1)&gt;<br>&quot;a&quot; &amp; b')
    expect(Subject).not.toContain('Anna')
  })

  it('se il DNS non risponde il messaggio parte lo stesso', async () => {
    network.dns = { Status: 2 }
    const { submit } = contactClient(handler)
    expect(await submit()).toMatchObject(OK)
    expect(network.sent).toHaveLength(1)
    expect(logText()).toContain('dns_check_error')
  })
})

describe('errori di invio', () => {
  it.each([500, 401, 429])(
    'se il provider risponde %i, 503 e mai un falso "inviato"',
    async (status) => {
      network.mailStatus = status
      const { submit } = contactClient(handler)
      expect(await submit()).toMatchObject(UNAVAILABLE)
      expect(reasons()).toEqual([`email_error:http_${status}`, 'email_error'])
    },
  )

  it('un provider irraggiungibile dà lo stesso esito', async () => {
    const { submit, prepare } = contactClient(handler)
    const proof = await prepare()
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('connessione rifiutata')))
    expect(await submit({ envelope: proof })).toMatchObject(UNAVAILABLE)
    expect(reasons()).toContain('email_error:network')
  })
})

describe('limiti di tempo verso DNS e provider email', () => {
  it.each([
    ['quelli di site/limits.ts', {}, 1],
    ['gli stessi allungati, se lo chiede un test', { 'x-test-time-limit-factor': '5' }, 5],
  ])('sono %s', async (_, headers, factor) => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    try {
      const { submit, prepare } = contactClient(handler)
      const proof = await prepare()
      timeout.mockClear()
      expect(await submit({ envelope: proof, headers })).toMatchObject(OK)
      expect(timeout.mock.calls).toEqual([
        [limits.emailDomain.timeoutMs * factor],
        [limits.email.timeoutMs * factor],
      ])
      // Ed è quel limite a fermare le due richieste, nell'ordine: DNS, poi email
      const signals = vi.mocked(fetch).mock.calls.map(([, init]) => init?.signal)
      expect(signals).toEqual(timeout.mock.results.map(({ value }) => value as AbortSignal))
      expect(signals).toHaveLength(2)
    } finally {
      timeout.mockRestore()
    }
  })
})

describe('blocchi', () => {
  it('ALTCHA mancante, alterata, scaduta o riusata', async () => {
    const { submit, prepare } = contactClient(handler)
    const proof = await prepare()
    expect(
      await submit({ envelope: { formToken: proof.formToken, altcha: undefined } }),
    ).toMatchObject(INVALID)
    expect(await submit({ envelope: { ...proof, altcha: `${proof.altcha}AA` } })).toMatchObject(
      INVALID,
    )
    expect(await submit({ envelope: proof, offsetMs: 601_000 })).toMatchObject(INVALID)
    expect(network.sent).toEqual([])
    expect(await submit({ envelope: proof })).toMatchObject(OK)
    expect(await submit({ envelope: proof })).toMatchObject(INVALID)
    expect(network.sent).toHaveLength(1)
    expect(reasons().at(-1)).toBe('altcha:replay')
  })

  it('il token del form vale solo con la challenge con cui è arrivato', async () => {
    const { submit, prepare } = contactClient(handler)
    const old = await prepare()
    expect(await submit({ envelope: old })).toMatchObject(OK)
    // Cinque secondi dopo: challenge nuova, risolta e inviata subito con il token di prima, che
    // da solo risulterebbe abbastanza vecchio da superare il tempo minimo di compilazione
    const fresh = await prepare(5000)
    const mixed = { altcha: fresh.altcha, formToken: old.formToken }
    expect(await submit({ envelope: mixed, offsetMs: 5000 })).toMatchObject(INVALID)
    expect(reasons().at(-1)).toBe('form:signature')
    // Con il suo token la stessa fretta si vede
    const hasty = await prepare(5000)
    expect(await submit({ envelope: hasty, offsetMs: 5000 })).toMatchObject(INVALID)
    expect(reasons().at(-1)).toBe('form:too_fast')
    expect(network.sent).toHaveLength(1)
  })

  it('honeypot e spam evidente ricevono un successo finto, senza email', async () => {
    const { submit } = contactClient(handler)
    expect(await submit({ envelope: { referral: 'https://spam.test' } })).toMatchObject(OK)
    const message = Array.from({ length: 10 }, () => 'Compra su https://spam.test').join(' ')
    expect(await submit({ contact: { message } })).toMatchObject(OK)
    expect(network.sent).toEqual([])
    expect(network.dnsQueries).toEqual([])
    expect(reasons()).toEqual(['honeypot', 'content:spam'])
  })

  it('il successo finto non arriva prima di uno vero, né senza un token valido', async () => {
    const { submit } = contactClient(handler)
    const envelope = { referral: 'https://spam.test' }
    // Altrimenti basterebbe un token sbagliato per capire quali contenuti vengono scartati
    expect(await submit({ envelope, offsetMs: 0 })).toMatchObject(INVALID)

    const { submit: submitAgain, prepare } = contactClient(handler)
    const proof = await prepare()
    const started = performance.now()
    expect(await submitAgain({ envelope: { ...envelope, ...proof } })).toMatchObject(OK)
    expect(performance.now() - started).toBeGreaterThan(290)
  })

  it('un invio troppo veloce', async () => {
    const { submit } = contactClient(handler)
    expect(await submit({ offsetMs: 0 })).toMatchObject(INVALID)
    expect(reasons()).toEqual(['form:too_fast'])
  })

  it('contenuti non validi, tutti con la stessa risposta', async () => {
    const { submit } = contactClient(handler)
    for (const contact of [
      { name: 'Anna\r\nBcc: x@y.test' },
      { email: 'anna@posta.test\r\nBcc: x@y.test' },
      { message: 'https://a.test https://b.test https://c.test https://d.test ciao' },
      { email: 'anna@127.0.0.1' },
      { extra: 'x' },
    ]) {
      expect(await submit({ contact })).toMatchObject(INVALID)
    }
    network.dns = { Status: 3 }
    expect(await submit({ contact: { email: 'anna@inesistente.test' } })).toMatchObject(INVALID)
    expect(network.sent).toEqual([])
  })

  it('con le quote non raggiungibili risponde 503 senza inviare', async () => {
    const { submit, prepare } = contactClient(handler)
    const proof = await prepare()
    expect(
      await submit({ envelope: proof, headers: { 'x-test-fault': 'quota-store' } }),
    ).toMatchObject(UNAVAILABLE)
    expect(network.sent).toEqual([])
  })
})

describe('limiti', () => {
  it('3 invii ogni 10 minuti per IP, poi si riparte alla scadenza', async () => {
    const { submit, prepare } = contactClient(handler)
    const send = (index: number) =>
      submit({ ip: '203.0.113.50', contact: { email: `p${index}@posta.test` } })
    for (let index = 0; index < 3; index++) expect(await send(index)).toMatchObject(OK)
    const blocked = await send(4)
    expect(blocked).toMatchObject(LIMITED)
    expect(blocked.headers.get('Retry-After')).toBe('600')
    expect(network.sent).toHaveLength(3)
    // Finestra scaduta
    const later = 5000 + 601_000
    const envelope = await prepare(later - 5000)
    expect(await submit({ ip: '203.0.113.50', envelope, offsetMs: later })).toMatchObject(OK)
  })

  it('3 al giorno per indirizzo, contando maiuscole e alias come lo stesso', async () => {
    const { submit, prepare } = contactClient(handler)
    for (const email of ['A@posta.test', 'a@posta.test', 'a+1@posta.test']) {
      expect(await submit({ contact: { email } })).toMatchObject(OK)
    }
    expect(await submit({ contact: { email: 'a+2@posta.test' } })).toMatchObject(LIMITED)
    expect(await submit({ contact: { email: 'b@posta.test' } })).toMatchObject(OK)
    // Il giorno dopo si può scrivere di nuovo
    const contact = { email: 'a@posta.test' }
    const envelope = await prepare(DAY)
    expect(await submit({ contact, envelope, offsetMs: DAY + 5000 })).toMatchObject(OK)
  })

  it('una richiesta costa al massimo 4 chiamate ai Durable Object', async () => {
    const { namespace, calls } = fakeNamespace()
    const { submit, prepare } = contactClient(handler, { LIMITER: namespace })
    const proof = await prepare()
    expect(calls.names).toHaveLength(2)
    await submit({ envelope: proof })
    expect(calls.names).toHaveLength(6)
  })

  it('oltre il tetto globale nessuna email, e un solo avviso al giorno al titolare', async () => {
    const original = { ...limits.email, ceilings: { ...limits.email.ceilings } }
    Object.assign(limits.email, { dailyCap: 2 })
    limits.email.ceilings.notification = 2
    try {
      const { submit } = contactClient(handler)
      const send = (index: number) => submit({ contact: { email: `t${index}@posta.test` } })
      expect(await send(1)).toMatchObject(OK)
      expect(await send(2)).toMatchObject(OK)
      expect(await send(3)).toMatchObject(UNAVAILABLE)
      expect(await send(4)).toMatchObject(UNAVAILABLE)
      const subjects = network.sent.map(({ Subject }) => Subject)
      expect(subjects.filter((subject) => subject === 'Nuovo messaggio dal sito')).toHaveLength(2)
      expect(subjects.filter((subject) => subject.startsWith('Tetto'))).toHaveLength(1)
    } finally {
      Object.assign(limits.email, original)
    }
  })
})

describe('avviso al titolare quando le email si fermano', () => {
  const original = { ...limits.email, ceilings: { ...limits.email.ceilings } }
  afterEach(() => void Object.assign(limits.email, structuredClone(original)))
  const setCaps = (dailyCap: number, notification: number) =>
    Object.assign(limits.email, {
      dailyCap,
      ceilings: { ...original.ceilings, notification, autoReply: 0 },
    })

  const MINUTES = 60_000
  const NOTIFICATION = 'Nuovo messaggio dal sito'
  const CLASS_ALERT = 'Limite giornaliero raggiunto: email "notification"'
  const GLOBAL_ALERT = 'Tetto giornaliero di email raggiunto'
  const alerts = () =>
    network.sent.map(({ Subject }) => Subject).filter((subject) => subject !== NOTIFICATION)
  /** Un invio a quella distanza dall'inizio del test, ogni volta da una persona diversa */
  const sender = () => {
    const { submit } = contactClient(handler)
    const start = Date.now()
    let index = 0
    return async (minutes: number) => {
      vi.setSystemTime(start + minutes * MINUTES)
      return submit({ contact: { email: `a${index++}@posta.test` } })
    }
  }

  it('arriva anche quando si ferma una sola classe, una volta al giorno', async () => {
    // Un progetto che riserva spazio alle email di sicurezza abbassa la classe del form
    setCaps(10, 1)
    const send = sender()
    expect(await send(0)).toMatchObject(OK)
    expect(alerts()).toEqual([])
    expect(await send(1)).toMatchObject(UNAVAILABLE)
    expect(alerts()).toEqual([CLASS_ALERT])
    expect(network.sent.at(-1)!.To).toEqual([{ Email: company.email }])
    expect(await send(2)).toMatchObject(UNAVAILABLE)
    expect(await send(60)).toMatchObject(UNAVAILABLE)
    expect(alerts()).toEqual([CLASS_ALERT])
    // Trascorse 24 ore da entrambe le email, un nuovo stop è una notizia nuova
    expect(await send(25 * 60)).toMatchObject(OK)
    expect(await send(25 * 60 + 1)).toMatchObject(UNAVAILABLE)
    expect(alerts()).toEqual([CLASS_ALERT, CLASS_ALERT])
  })

  it('quello di una classe conta nel tetto globale e non lo supera', async () => {
    setCaps(2, 1)
    const send = sender()
    expect(await send(0)).toMatchObject(OK)
    // Il secondo e ultimo posto lo prende l'avviso della classe
    expect(await send(1)).toMatchObject(UNAVAILABLE)
    expect(alerts()).toEqual([CLASS_ALERT])
    // Ora il tetto globale è finito: parte il suo avviso, l'unica email oltre il tetto
    for (const minutes of [2, 3, 30]) expect(await send(minutes)).toMatchObject(UNAVAILABLE)
    expect(alerts()).toEqual([CLASS_ALERT, GLOBAL_ALERT])
  })

  it('se intanto finisce il tetto globale parte il suo avviso, non quello della classe', async () => {
    setCaps(2, 1)
    // Tra il rifiuto della notifica e il suo avviso un'altra email, es. di sicurezza, prende l'ultimo
    // posto: qui lo fa il contatore stesso, subito prima che l'avviso chieda il suo
    let cap: QuotaObject | undefined
    const open: OpenQuotaObject = async (name) => {
      const quotas = await openDevQuotas(name)
      return {
        ...quotas,
        consume: async (bucket, windows, now) => {
          if (bucket === 'emails') cap = quotas
          if (bucket === 'class:notification') {
            await cap!.consume('emails', [{ limit: 2, seconds: DAY / 1000 }], now)
          }
          return quotas.consume(bucket, windows, now)
        },
      }
    }
    const { submit } = contactClient(handler, { LIMITER: fakeNamespace(open).namespace })
    expect(await submit({ contact: { email: 'a@posta.test' } })).toMatchObject(OK)
    expect(await submit({ contact: { email: 'b@posta.test' } })).toMatchObject(UNAVAILABLE)
    // Quello della classe sarebbe la seconda email oltre il tetto
    expect(alerts()).toEqual([GLOBAL_ALERT])
    expect(await submit({ contact: { email: 'c@posta.test' } })).toMatchObject(UNAVAILABLE)
    expect(alerts()).toEqual([GLOBAL_ALERT])
  })

  it.each([
    ['una classe', 10, CLASS_ALERT],
    ['il tetto globale', 1, GLOBAL_ALERT],
  ])('se il provider lo rifiuta si riprova, senza insistere: %s', async (_, dailyCap, alert) => {
    setCaps(dailyCap, 1)
    const send = sender()
    const answer = globalThis.fetch
    let isRefusing = true
    let attempts = 0
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
      const isAlert = String(init?.body).includes('"cap-alert"')
      if (isAlert) attempts++
      if (isAlert && isRefusing) return Promise.resolve(Response.json({}, { status: 500 }))
      return answer(input, init)
    })
    expect(await send(0)).toMatchObject(OK)
    expect(await send(1)).toMatchObject(UNAVAILABLE)
    expect(await send(2)).toMatchObject(UNAVAILABLE)
    expect(attempts).toBe(1)
    expect(await send(15)).toMatchObject(UNAVAILABLE)
    expect(attempts).toBe(2)
    isRefusing = false
    expect(await send(20)).toMatchObject(UNAVAILABLE)
    expect(alerts()).toEqual([])
    expect(await send(30)).toMatchObject(UNAVAILABLE)
    expect(alerts()).toEqual([alert])
    // Partito: per oggi basta
    expect(await send(45)).toMatchObject(UNAVAILABLE)
    expect([alerts(), attempts]).toEqual([[alert], 3])
  })

  it('un avviso sempre rifiutato si ferma a tre tentativi, senza occupare altri posti del tetto', async () => {
    setCaps(10, 1)
    const send = sender()
    const answer = globalThis.fetch
    let attempts = 0
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
      if (!String(init?.body).includes('"cap-alert"')) return answer(input, init)
      attempts++
      return Promise.resolve(Response.json({}, { status: 400 }))
    })
    expect(await send(0)).toMatchObject(OK)
    for (let hour = 1; hour <= 6; hour++) expect(await send(hour * 60)).toMatchObject(UNAVAILABLE)
    expect(attempts).toBe(3)
  })

  // Chi sta in mezzo ha perso la risposta del provider, che può aver accettato l'email
  it.each([502, 504])(
    'una risposta %i di un intermediario non dice che è stato rifiutato: non si riprova',
    async (status) => {
      setCaps(10, 1)
      const send = sender()
      const answer = globalThis.fetch
      let attempts = 0
      vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
        if (!String(init?.body).includes('"cap-alert"')) return answer(input, init)
        attempts++
        return Promise.resolve(Response.json({}, { status }))
      })
      expect(await send(0)).toMatchObject(OK)
      for (const minutes of [1, 15, 30]) expect(await send(minutes)).toMatchObject(UNAVAILABLE)
      expect(attempts).toBe(1)
      expect(reasons()).toContain(`email_error:http_${status}`)
    },
  )

  it('se non si sa se è arrivato non si riprova: meglio nessun doppione', async () => {
    setCaps(10, 1)
    const send = sender()
    const answer = globalThis.fetch
    let attempts = 0
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
      if (!String(init?.body).includes('"cap-alert"')) return answer(input, init)
      attempts++
      return Promise.reject(new TypeError('connessione caduta'))
    })
    expect(await send(0)).toMatchObject(OK)
    for (const minutes of [1, 15, 30]) expect(await send(minutes)).toMatchObject(UNAVAILABLE)
    expect(attempts).toBe(1)
    expect(reasons()).toContain('email_error:network')
  })
})

describe('risposta automatica', () => {
  it('disattivata: a chi scrive non arriva nulla', async () => {
    expect(site.email.autoReply).toBe(false)
    await contactClient(handler).submit()
    expect(network.sent.map(({ To }) => To[0]!.Email)).toEqual([company.email])
  })

  it('attiva: una sola per indirizzo in 24 ore, senza testo dell’utente', async () => {
    site.email.autoReply = true
    try {
      const { submit } = contactClient(handler)
      const contact = { name: 'Testo-Pubblicitario', message: 'Compra il mio prodotto' }
      await submit({ contact, envelope: { locale: 'en' } })
      await submit({ contact: { ...contact, email: 'Anna+2@posta.test' } })
      const replies = network.sent.filter(({ To }) => To[0]!.Email !== company.email)
      expect(replies).toHaveLength(1)
      expect(replies[0]!.Subject).toBe('We have received your message')
      expect(JSON.stringify(replies)).not.toMatch(/Pubblicitario|prodotto/)
      expect(replies[0]).not.toHaveProperty('ReplyTo')
    } finally {
      site.email.autoReply = false
    }
  })

  it('se non parte, chi scrive riceve comunque la conferma', async () => {
    site.email.autoReply = true
    const ceiling = limits.email.ceilings.autoReply
    limits.email.ceilings.autoReply = 0
    try {
      expect(await contactClient(handler).submit()).toMatchObject(OK)
      expect(network.sent).toHaveLength(1)
      expect(reasons()).toEqual(['email_cap:autoReply'])
    } finally {
      site.email.autoReply = false
      limits.email.ceilings.autoReply = ceiling
    }
  })
})

describe('riservatezza dei log', () => {
  it('non contengono IP, email, nome o messaggio', async () => {
    const { submit } = contactClient(handler)
    const ip = '203.0.113.99'
    await submit({ ip, offsetMs: 0 })
    await submit({ ip, contact: { message: 'https://a.test' } })
    await submit({ ip, envelope: { referral: 'x' } })
    await submit({ ip })
    expect(reasons()).toHaveLength(4)
    expect(logText()).not.toMatch(/203\.0\.113|posta\.test|Anna|https:/)
  })
})
