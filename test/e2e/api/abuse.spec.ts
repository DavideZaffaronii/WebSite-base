import { request as httpRequest } from 'node:http'
import type { APIResponse } from '@playwright/test'
import { limits } from '../../../site/limits.ts'
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import { SUCCESS, TYPING_MS, getProof, postJson, submitContact } from '../support/contact.ts'
import { FIXTURE_LIMITED, FIXTURE_READS } from '../../fixtures/site-variant/names.ts'
import { site as variantSite } from '../../fixtures/site-variant/site.ts'
import { renderLimitedPage } from '../../../server/utils/abuse/limited-page.ts'
import { workerUnlessStatic } from '../support/answerer.ts'
import { CSP, expectDeclaredCsp } from '../support/csp.ts'
import { expect, randomEmail, randomIp, test } from '../support/fixtures.ts'
import { tightestWindow, withinOneWindow } from '../support/limits.ts'
import { mailpitHeaders, mailpitMessagesFrom } from '../support/mail.ts'

const MINUTE = 60_000
const DAY = 86_400_000
/** Dopo la scadenza di una challenge */
const EXPIRED_MS = limits.altcha.ttlSeconds * 1000 + MINUTE

async function expectReply(response: APIResponse, status: number, body: object) {
  expect([response.status(), await response.json()]).toEqual([status, body])
}
const expectInvalid = (response: APIResponse) => expectReply(response, 400, { error: 'invalid' })
const expectLimited = async (response: APIResponse) => {
  await expectReply(response, 429, { error: 'rate_limited' })
  expect(Number(response.headers()['retry-after'])).toBeGreaterThan(0)
}

/** Ciò che un browser manda quando apre una pagina */
const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
/**
 * Indirizzi di un gruppo di pagine che in ogni progetto arrivano al Worker, perché non sono file: uno
 * senza lingua, poi uno per ogni lingua
 */
const LIMITED_FOR_BROWSER = [
  FIXTURE_LIMITED.worker,
  ...variantSite.locales.map((locale) => `/${locale}${FIXTURE_LIMITED.root}/pagina-che-non-esiste`),
]

test('un invio valido via HTTP arriva a destinazione', async ({ request }) => {
  const email = randomEmail()
  await expectReply(await submitContact(request, { contact: { email } }), 200, SUCCESS)
  expect(await mailpitMessagesFrom(email)).toHaveLength(1)
})

test.describe('controlli prima di leggere il contenuto', () => {
  const body = JSON.stringify({ purpose: 'contact' })

  for (const [label, headers, status] of [
    ['Origin di un altro sito', { Origin: 'https://altro.example' }, 403],
    ['Origin "null"', { Origin: 'null' }, 403],
    ['form classico', { 'Content-Type': 'application/x-www-form-urlencoded' }, 415],
    ['testo semplice', { 'Content-Type': 'text/plain' }, 415],
  ] as const) {
    test(`rifiuta: ${label}`, async ({ request }) => {
      const response = await postJson(request, '/api/challenge', body, { headers })
      await expectReply(response, status, { error: 'invalid' })
      expect(response.headers()).not.toHaveProperty('access-control-allow-origin')
    })
  }

  test('rifiuta un body troppo grande, anche senza Content-Length', async ({ request }) => {
    const tooLarge = 'x'.repeat(limits.request.endpoints['/api/contact'].maxBodyBytes + 1)
    await expectReply(await postJson(request, '/api/contact', tooLarge), 413, { error: 'invalid' })

    const status = await new Promise<number | undefined>((resolve, reject) => {
      const outgoing = httpRequest(
        `${localUrl(ports.main)}/api/contact`,
        {
          method: 'POST',
          headers: {
            Origin: localUrl(ports.main),
            'Content-Type': 'application/json',
            'CF-Connecting-IP': randomIp(),
            'Transfer-Encoding': 'chunked',
          },
        },
        (response) => {
          response.resume()
          resolve(response.statusCode)
        },
      )
      outgoing.once('error', reject)
      for (let index = 0; index < 8; index++) outgoing.write('x'.repeat(8192))
      outgoing.end()
    })
    expect(status).toBe(413)
  })

  test('nessuna operazione tramite GET', async ({ request }) => {
    for (const path of ['/api/contact', '/api/challenge', '/api/consent']) {
      expect([404, 405]).toContain((await request.get(path)).status())
    }
  })
})

test.describe('ALTCHA', () => {
  test('mancante, alterata o scaduta: rifiutata', async ({ request }) => {
    const proof = await getProof(request)
    const { formToken } = proof
    await expectInvalid(
      await submitContact(request, { envelope: { formToken, altcha: undefined } }),
    )
    const altered = Buffer.from(proof.altcha, 'base64').toString().replace('"contact"', '"altro"')
    const altcha = Buffer.from(altered).toString('base64')
    await expectInvalid(await submitContact(request, { envelope: { formToken, altcha } }))
    await expectInvalid(await submitContact(request, { envelope: proof, offsetMs: EXPIRED_MS }))
    // Sbagliare non la consuma: quella vera vale ancora
    await expectReply(await submitContact(request, { envelope: proof }), 200, SUCCESS)
  })

  test('riutilizzata: due richieste parallele, ne passa una sola', async ({ request }) => {
    const envelope = await getProof(request)
    const email = randomEmail()
    const replies = await Promise.all(
      [1, 2].map(() => submitContact(request, { envelope, contact: { email } })),
    )
    expect(replies.map((reply) => reply.status()).sort()).toEqual([200, 400])
    expect(await mailpitMessagesFrom(email)).toHaveLength(1)
    await expectInvalid(await submitContact(request, { envelope }))
  })

  // L'aumento della difficoltà è verificato in test/unit/abuse/protected-handler.test.ts
  test('chiederne molte di seguito fa scattare il limite', async ({ request }) => {
    // Quello delle raffiche, o quello delle challenge se il progetto l'ha reso più stretto
    const allowed = Math.min(limits.burst.limit, tightestWindow(limits.quotas.challengePerIp).limit)
    const statuses = await withinOneWindow(async () => {
      const ip = randomIp()
      const received: number[] = []
      for (let index = 0; index <= allowed; index++) {
        const reply = await postJson(request, '/api/challenge', { purpose: 'contact' }, { ip })
        received.push(reply.status())
      }
      return received
    })
    expect(statuses).toEqual([...Array<number>(allowed).fill(200), 429])
  })
})

test.describe('contenuto', () => {
  test('honeypot e spam evidente: successo finto, nessuna email', async ({ request }) => {
    const email = randomEmail()
    const honeypot = await submitContact(request, {
      contact: { email },
      envelope: { referral: 'https://spam.test' },
    })
    await expectReply(honeypot, 200, SUCCESS)
    const message = 'Compra https://spam.test '.repeat(limits.content.spamLinks + 2)
    await expectReply(await submitContact(request, { contact: { email, message } }), 200, SUCCESS)
    expect(await mailpitMessagesFrom(email)).toEqual([])
  })

  test('invio troppo veloce: rifiutato', async ({ request }) => {
    const envelope = await getProof(request)
    // L'orologio dell'invio torna all'istante scritto nel token: il tempo speso a risolvere la prova,
    // che su un computer lento supera da solo il minimo, non conta come tempo di compilazione
    const issuedAt = Number(envelope.formToken.split('.')[0])
    const offsetMs = issuedAt - Date.now() - TYPING_MS
    await expectInvalid(await submitContact(request, { envelope, offsetMs }))
  })

  test('token del form di un invio precedente con una ALTCHA nuova: rifiutato', async ({
    request,
  }) => {
    const old = await getProof(request)
    await expectReply(await submitContact(request, { envelope: old }), 200, SUCCESS)
    // Il token di prima ha già l'età giusta: senza il legame con la challenge passerebbe subito
    const fresh = await getProof(request, { offsetMs: TYPING_MS })
    const envelope = { altcha: fresh.altcha, formToken: old.formToken }
    await expectInvalid(await submitContact(request, { envelope }))
  })

  for (const [label, contact] of [
    ['header injection nel nome', { name: 'Anna\r\nBcc: vittima@altro.test' }],
    ['header injection nell’email', { email: 'anna@posta.test\r\nBcc: vittima@altro.test' }],
    ['troppi link', { message: `${'https://a.test '.repeat(limits.content.maxLinks + 1)}testo` }],
    ['solo link', { message: 'https://a.test' }],
    ['messaggio troppo lungo', { message: 'a'.repeat(limits.content.messageMaxLength + 1) }],
    ['dominio senza server di posta', { email: 'anna@senza-posta.test' }],
    ['dominio che dichiara di non ricevere email', { email: 'anna@mx-nullo.test' }],
    ['dominio inesistente', { email: 'anna@inesistente.test' }],
    ['indirizzo IP come dominio', { email: 'anna@127.0.0.1' }],
  ] as const) {
    test(`rifiuta con la stessa risposta: ${label}`, async ({ request }) => {
      await expectInvalid(await submitContact(request, { contact }))
    })
  }

  test('HTML e intestazioni: tutto resta testo', async ({ request }) => {
    const email = randomEmail()
    const contact = { email, name: '<b>Anna</b>', message: '<img src=x onerror=alert(1)>' }
    await expectReply(await submitContact(request, { contact }), 200, SUCCESS)
    const [message] = await mailpitMessagesFrom(email)
    expect(message!.HTML).not.toMatch(/<img|<b>/)
    const headers = await mailpitHeaders(message!.ID)
    expect(headers).not.toHaveProperty('Bcc')
    expect(headers['Reply-To']).toEqual([`<${email}>`])
  })
})

test.describe('limiti', () => {
  test('per IP: intestazioni falsificate e indirizzi dello stesso /64 non aggirano il limite', async ({
    request,
  }) => {
    const prefix = randomIp().replace('::1', '')
    const send = (index: number, offsetMs = 0) =>
      submitContact(request, {
        ip: `${prefix}:${index}:a:b:c`,
        headers: { 'X-Forwarded-For': `198.51.100.${index}`, 'X-Real-IP': `198.51.100.${index}` },
        offsetMs,
      })
    const { limit, seconds } = tightestWindow(limits.quotas.contactPerIp)
    for (let index = 1; index <= limit; index++) await expectReply(await send(index), 200, SUCCESS)
    await expectLimited(await send(limit + 1))
    // Passata la finestra si può scrivere di nuovo
    await expectReply(await send(limit + 2, seconds * 1000 + MINUTE), 200, SUCCESS)
  })

  test('per indirizzo: maiuscole e alias condividono il limite', async ({ request }) => {
    const [name, domain] = randomEmail().split('@')
    const { limit } = tightestWindow(limits.quotas.contactPerSender)
    for (let index = 0; index < limit; index++) {
      const local = [name!.toUpperCase(), name][index] ?? `${name}+${index}`
      const contact = { email: `${local}@${domain}` }
      await expectReply(await submitContact(request, { contact }), 200, SUCCESS)
    }
    const contact = { email: `${name}+altro@${domain}` }
    await expectLimited(await submitContact(request, { contact }))
    await expectReply(
      await submitContact(request, { contact, offsetMs: DAY + MINUTE }),
      200,
      SUCCESS,
    )
  })

  test('raffiche: oltre il limite di richieste dallo stesso IP, 429 immediato', async ({
    request,
  }) => {
    const replies = await withinOneWindow(() => {
      const ip = randomIp()
      return Promise.all(
        Array.from({ length: limits.burst.limit + 20 }, () =>
          postJson(request, '/api/consent', {}, { ip }),
        ),
      )
    })
    const limited = replies.filter((reply) => reply.status() === 429)
    expect(limited).toHaveLength(20)
    await expectLimited(limited[0]!)
  })

  test('raffiche: scrivere lo stesso indirizzo in altri modi non crea contatori nuovi', async ({
    request,
  }) => {
    // /api/%63onsent, /api/c%6Fnsent…: per il sito sono tutti /api/consent
    const encode = (letter: string) => `%${letter.charCodeAt(0).toString(16)}`
    const paths = [
      ...[...'consent'].map(
        (letter, index, all) =>
          `/api/${all.map((other, i) => (i === index ? encode(letter) : other)).join('')}`,
      ),
      // Un `?` codificato: il router lo legge come l'inizio della query
      ...['/api/consent%3F', '/api/consent%3Fa=1'],
    ]
    const replies = await withinOneWindow(() => {
      const ip = randomIp()
      return Promise.all(
        Array.from({ length: limits.burst.limit + 22 }, (_, index) =>
          postJson(request, paths[index % paths.length]!, {}, { ip }),
        ),
      )
    })
    const statuses = replies.map((reply) => reply.status())
    expect(statuses).not.toContain(404)
    expect(statuses.filter((status) => status === 429)).toHaveLength(22)
  })

  test('raffiche: anche le letture si contano, ma solo dove il progetto lo dichiara', async ({
    request,
  }) => {
    const { limit } = limits.burst
    const read = (origin: string, path: string, ip: string) =>
      request.get(`${origin}${path}`, { headers: { 'CF-Connecting-IP': ip } })
    const [declared, other, undeclared, write] = await withinOneWindow(async () => {
      const ip = randomIp()
      const variant = localUrl(ports.variant)
      const send = (origin: string, path: string) =>
        Promise.all(
          Array.from({ length: limit + 5 }, (_, index) => read(origin, `${path}/${index}`, ip)),
        )
      return [
        await send(variant, FIXTURE_READS),
        await send(variant, '/api/e2e-fixture-altro'),
        await send(localUrl(ports.main), FIXTURE_READS),
        await postJson(request, `${FIXTURE_READS}/1`, {}, { ip, base: variant }),
      ] as const
    })
    const limited = declared.filter((reply) => reply.status() === 429)
    expect(limited).toHaveLength(5)
    await expectLimited(limited[0]!)
    for (const reply of [...other, ...undeclared]) expect(reply.status()).toBe(404)
    // Chi ha letto troppo può ancora inviare: le scritture hanno un contatore loro
    expect(write.status()).not.toBe(429)
  })

  test('raffiche: le pagine di un gruppo hanno un contatore solo, in ogni lingua', async ({
    request,
  }) => {
    const { limit } = limits.burst
    const variant = localUrl(ports.variant)
    const pages = variantSite.locales.flatMap((locale) =>
      [FIXTURE_LIMITED.page, FIXTURE_LIMITED.spa].map((path) => `/${locale}/${path}`),
    )
    // In un progetto tutto statico sono file: li serve Cloudflare senza passare dal Worker, e lì nessun
    // limite può valere. Quella scritta da un gestore resta del Worker ovunque
    const rendered = pages.filter((path) => workerUnlessStatic('variant', path) === 'worker')
    const files = pages.filter((path) => !rendered.includes(path))
    const counted = [FIXTURE_LIMITED.worker, ...rendered]
    // Meno richieste del limite per ogni pagina: lo superano solo contate insieme
    const perPage = Math.ceil((limit + 5) / counted.length)
    expect(rendered.length === 0 || perPage < limit, `${perPage} richieste per pagina`).toBe(true)

    const [group, served, outside, undeclared, asBrowser] = await withinOneWindow(async () => {
      const ip = randomIp()
      const send = (origin: string, paths: readonly string[], count = limit + 5, headers = {}) =>
        Promise.all(
          Array.from({ length: count }, (_, index) =>
            request.get(`${origin}${paths[index % paths.length]}`, {
              headers: { 'CF-Connecting-IP': ip, ...headers },
            }),
          ),
        )
      return [
        await send(variant, counted),
        await send(variant, files, files.length),
        // Un indirizzo che inizia allo stesso modo non è del gruppo
        await send(variant, [`/it${FIXTURE_LIMITED.root}x`, `${FIXTURE_LIMITED.root}x/1`]),
        await send(localUrl(ports.main), counted),
        // Ormai oltre il limite: ciò che riceve un browser, con e senza la lingua nell'indirizzo
        await send(variant, LIMITED_FOR_BROWSER, LIMITED_FOR_BROWSER.length, { Accept: BROWSER }),
      ] as const
    })
    const statuses = group.map((reply) => reply.status())
    expect(statuses.filter((status) => status === 200)).toHaveLength(limit)
    const limited = group.filter((reply) => reply.status() === 429)
    expect(limited).toHaveLength(5)
    // Chi non chiede una pagina riceve il JSON di ogni altro limite
    await expectLimited(limited[0]!)
    for (const reply of served) expect(reply.status(), reply.url()).toBe(200)
    for (const reply of [...outside, ...undeclared]) expect(reply.status(), reply.url()).toBe(404)

    const languages = [variantSite.defaultLocale, ...variantSite.locales]
    expect(asBrowser).toHaveLength(languages.length)
    for (const [index, reply] of asBrowser.entries()) {
      expect(reply.status(), reply.url()).toBe(429)
      expect(await reply.text(), reply.url()).toBe(
        renderLimitedPage('rate_limited', languages[index]!),
      )
      expect(reply.headers(), reply.url()).toMatchObject({
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'retry-after': String(limits.burst.periodSeconds),
      })
      // La CSP del sito, senza hash: la pagina non ha script
      expectDeclaredCsp(reply.headers()[CSP], variantSite)
      expect(reply.headers()[CSP], reply.url()).not.toContain("'sha256-")
    }
  })

  test('raffiche: scrivere l’indirizzo di una pagina in altri modi non la toglie dal gruppo', async ({
    request,
  }) => {
    const { limit } = limits.burst
    const { root, worker } = FIXTURE_LIMITED
    // Forme che in ogni progetto arrivano al Worker. Nessuna porta a un file: in un sito tutto statico
    // `/it${root}/` o `//it${root}` sono redirect di Cloudflare verso la pagina, che lì è un file
    const forms = [
      worker,
      `${worker}/`,
      `/${worker}`,
      worker.replace('-', '%2D'),
      `${worker}%3Fa=1`,
      `${root}/%2F`,
      `/it${root}/pagina-che-non-esiste`,
      `/en${root}/pagina%2Fche-non-esiste`,
      `/en${root}//pagina-che-non-esiste/`,
    ]
    const replies = await withinOneWindow(() => {
      const ip = randomIp()
      return Promise.all(
        Array.from({ length: limit + 5 }, (_, index) =>
          request.get(`${localUrl(ports.variant)}${forms[index % forms.length]}`, {
            headers: { 'CF-Connecting-IP': ip },
          }),
        ),
      )
    })
    expect(Math.ceil((limit + 5) / forms.length)).toBeLessThan(limit)
    const limited = replies.filter((reply) => reply.status() === 429)
    expect(limited).toHaveLength(5)
    await expectLimited(limited[0]!)
  })

  test('una pagina di un gruppo non accetta scritture, comunque sia scritto il suo indirizzo', async ({
    request,
  }) => {
    const { root, worker, page, spa, endpoint } = FIXTURE_LIMITED
    const variant = localUrl(ports.variant)
    const write = (method: string, url: string) =>
      request.fetch(url, {
        method,
        headers: {
          Origin: new URL(url).origin,
          'Content-Type': 'application/json',
          'CF-Connecting-IP': randomIp(),
        },
        data: '{}',
      })
    // Le pagine di Nuxt in un progetto tutto statico sono file, e a una scrittura risponde Cloudflare
    const rendered = variantSite.locales
      .flatMap((locale) => [page, spa].map((path) => `/${locale}/${path}`))
      .filter((path) => workerUnlessStatic('variant', path) === 'worker')
      .flatMap((path) => [path, `${path}/`, `/${path}`, path.replace('-', '%2D'), `${path}?a=1`])
    const always = [worker, `${worker}/`, `/${worker}`, worker.replace('-', '%2D')]
    const missing = [`/it${root}/pagina-che-non-esiste`, `/en${root}/pagina%2Fche-non-esiste`]
    for (const path of [...rendered, ...always, ...missing]) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const reply = await write(method, `${variant}${path}`)
        const label = `${method} ${path}`
        expect([label, reply.status(), await reply.text()]).toEqual([
          label,
          405,
          JSON.stringify({ error: 'invalid' }),
        ])
        expect(reply.headers(), label).toMatchObject({
          allow: 'GET, HEAD',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-robots-tag': 'noindex',
        })
        expectDeclaredCsp(reply.headers()[CSP], variantSite)
      }
    }
    // Un endpoint dichiarato lì sotto, un indirizzo fuori dal gruppo, un sito che non dichiara gruppi
    for (const url of [
      `${variant}${endpoint}`,
      `${variant}/it${root}x`,
      `${localUrl(ports.main)}${worker}`,
    ]) {
      expect((await write('POST', url)).status(), url).toBe(404)
    }
  })

  test('raffiche sulle letture: scrivere l’indirizzo in altri modi non toglie il limite', async ({
    request,
  }) => {
    const { limit } = limits.burst
    // Forme con cui il router arriva a un gestore sotto il percorso dichiarato, se c'è: una barra
    // codificata o in più è il nome di ciò che si legge, un `?` codificato apre la query
    const forms = ['%2F', '%2f%2F', '%252F', '/', 'a%3Fb=1', 'a%2Fb', '%20']
    const replies = await withinOneWindow(() => {
      const ip = randomIp()
      return Promise.all(
        Array.from({ length: limit + forms.length }, (_, index) =>
          request.get(`${localUrl(ports.variant)}${FIXTURE_READS}/${forms[index % forms.length]}`, {
            headers: { 'CF-Connecting-IP': ip },
          }),
        ),
      )
    })
    const statuses = replies.map((reply) => reply.status())
    expect(statuses.filter((status) => status === 429)).toHaveLength(forms.length)
    expect(statuses.filter((status) => status === 404)).toHaveLength(limit)
  })

  // `quota-timeout` tiene fermo l'archivio per 60 secondi e poi lo lascia rispondere: senza il limite di
  // tempo del Worker la risposta sarebbe un 200. Che scatti esattamente a `quotaStore.timeoutMs` lo
  // prova, con l'orologio finto, test/unit/abuse/protected-handler.test.ts
  for (const fault of ['quota-store', 'quota-timeout']) {
    test(`quote non raggiungibili (${fault}): 503 e nessuna email`, async ({ request }) => {
      const envelope = await getProof(request)
      const email = randomEmail()
      const reply = await submitContact(request, {
        envelope,
        contact: { email },
        headers: { 'x-test-fault': fault },
      })
      await expectReply(reply, 503, { error: 'unavailable' })
      expect(Number(reply.headers()['retry-after'])).toBeGreaterThan(0)
      expect(await mailpitMessagesFrom(email)).toEqual([])
    })
  }
})
