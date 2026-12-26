/**
 * Una richiesta malformata riceve un rifiuto generico, mai un errore del server né un dettaglio
 * interno. Le route si leggono dal build, quindi un endpoint aggiunto da un progetto è provato da solo:
 * uno che legge il corpo senza schema fa fallire questo test. Per provare anche ciò che sta dietro un
 * accesso, `apiProbe` in test/e2e/project-setup.ts.
 */
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import type { ApiProbe, E2eInstance } from '../../../scripts/lib/e2e-setup.ts'
import { site } from '../../../site/site.ts'
import { projectSetup } from '../project-setup.ts'
import { TIME_LIMITS, expect, randomIp, test } from '../support/fixtures.ts'
import {
  WORKERS,
  fillParams,
  inGroups,
  readRoutes,
  unusualForms,
  type Route,
} from '../support/routes.ts'

const JSON_TYPE = 'application/json'
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
const READS = ['GET', 'HEAD', 'OPTIONS']

/**
 * Corpi validi degli endpoint della base: ogni richiesta ne guasta un campo. La verifica anti-bot del
 * form di contatto qui non passa mai: ciò che viene dopo lo provano abuse.spec.ts e i test unitari
 */
const BASE_PROBES: Record<string, ApiProbe> = {
  '/api/challenge': { body: { purpose: 'contact' } },
  '/api/consent': {
    body: {
      categories: ['necessary'],
      revision: site.policyVersion,
      data: null,
      consentTimestamp: '2026-01-01T00:00:00.000Z',
      consentId: 'b2f0c3de-7d5b-4a43-9f0e-0d8f8a3f1c55',
      services: {},
      languageCode: 'it',
      lastConsentTimestamp: '2026-01-01T00:00:00.000Z',
      expirationTime: 0,
    },
  },
  '/api/contact': {
    body: {
      altcha: 'x',
      formToken: 'x',
      referral: '',
      locale: 'it',
      contact: { name: 'x', email: 'x@posta.test', message: 'x' },
    },
  },
}

const nested = (open: string, close: string, depth: number) =>
  open.repeat(depth) + (close ? `1${close.repeat(depth)}` : '')

/** Testi inviati come JSON: vuoti, interrotti, del tipo sbagliato, enormi, molto annidati */
const JSON_BODIES: (string | Buffer)[] = [
  ...['', ' ', '{', '{"a":', '{a:1}', '[1,', '"', 'undefined', 'NaN', "{'a':1}", '{}{}', '\u0000'],
  ...['null', 'true', '0', '-1e999', '""', '"x"', '[]', '[null]', '{}', '{"":""}'],
  ...['{"__proto__":{"a":1}}', '{"constructor":{"prototype":{"a":1}}}', '{"toString":1}'],
  ...['{"length":-1}', '{"a":1,"a":2}', '{"a":"\\ud800"}', '﻿{}'],
  // UTF-8 non valido, e un BOM UTF-16
  Buffer.from([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d]),
  Buffer.from('﻿{"a":1}', 'utf16le'),
  // Sotto i limiti di dimensione più comuni: arriva a chi legge il corpo
  ...[nested('[', ']', 400), nested('{"a":', '}', 200), nested('[', '', 900)],
  // Sopra: deve fermarsi prima di essere letto per intero
  ...[nested('[', ']', 200_000), JSON.stringify({ a: 'x'.repeat(2_000_000) })],
]

/** Tipi di contenuto sbagliati, o giusti con un contenuto che non lo è */
const TYPED_BODIES: [type: string, body: string | Buffer][] = [
  ['x', '{}'],
  ['text/plain', '{}'],
  ['text/html', '<p>x</p>'],
  ['application/xml', '<a><b></a>'],
  ['application/json; charset=utf-16', '{}'],
  ['APPLICATION/JSON', '{'],
  ['application/json, text/plain', '{}'],
  ['application/x-www-form-urlencoded', 'a=1&a=2&%FF=%&=&__proto__[a]=1'],
  ['application/x-www-form-urlencoded', ''],
  // Senza `boundary`, con uno che nel corpo non c'è, e interrotto a metà di una parte
  ['multipart/form-data', 'x'],
  ['multipart/form-data; boundary=x', 'niente parti'],
  ['multipart/form-data; boundary=x', '--x\r\nContent-Disposition: form-data; name="a"; filename='],
  ['application/octet-stream', Buffer.from([0, 255, 254, 1])],
  ['image/png', 'non è un’immagine'],
  ['image/jpeg', ''],
  ['application/pdf', '%PDF-'],
]

const WRONG_VALUES: unknown[] = [
  ...[null, true, -1, 1.5, '', 'x'.repeat(3_000), '\u0000', '__proto__'],
  ...[[], [[]], {}, { toString: 1 }, { $ne: null }],
]

/** Il corpo valido con un solo campo guasto, assente o di troppo, anche dentro gli oggetti. */
function brokenBodies(body: Record<string, unknown>): Record<string, unknown>[] {
  return [
    { ...body, e2eUnknownField: 1 },
    ...Object.entries(body).flatMap(([name, value]) => {
      const others = Object.fromEntries(Object.entries(body).filter(([key]) => key !== name))
      const inner =
        value && typeof value === 'object' && !Array.isArray(value)
          ? brokenBodies(value as Record<string, unknown>)
          : []
      return [others, ...[...WRONG_VALUES, ...inner].map((wrong) => ({ ...body, [name]: wrong }))]
    }),
  ]
}

/** Valori insoliti dei parametri: `/api/ordini/:id` */
const PARAM_VALUES = [
  ...['0', '-1', '1e999', 'null', '__proto__', '%00', '%FF', '%F0%9F%98%80', "'%20OR%201=1--"],
  ...['..%2F..%2Fa', '%7B%7D', 'x'.repeat(2_000)],
]

interface Attempt {
  method: string
  path: string
  type?: string
  body?: string | Buffer
}

function attempts({ path, method }: Route, probe: ApiProbe): Attempt[] {
  const plain = fillParams(path)
  const writes = method
    ? READS.includes(method)
      ? []
      : [method]
    : METHODS.filter((name) => !READS.includes(name))
  const paths = [
    ...unusualForms(plain),
    ...(plain === path ? [] : PARAM_VALUES.map((value) => fillParams(path, value))),
  ]
  const json = { type: JSON_TYPE }
  return [
    ...METHODS.flatMap((name) => [
      { method: name, path: plain },
      ...(name === 'GET' || name === 'HEAD'
        ? []
        : [{ method: name, path: plain, ...json, body: '{' }]),
    ]),
    ...paths.flatMap((address) => [
      { method: 'GET', path: address },
      ...writes.map((name) => ({ method: name, path: address, ...json, body: '{}' })),
    ]),
    ...writes.flatMap((name) => [
      ...JSON_BODIES.map((body) => ({ method: name, path: plain, ...json, body })),
      ...TYPED_BODIES.map(([type, body]) => ({ method: name, path: plain, type, body })),
      ...(probe.body ? brokenBodies(probe.body) : []).map((body) => ({
        method: name,
        path: plain,
        ...json,
        body: JSON.stringify(body),
      })),
    ]),
  ]
}

/**
 * Ciò che non deve uscire: percorsi e punti del codice, testi del motore JavaScript, esiti di Zod (con
 * i nomi e i tipi dei campi), errori di un database.
 */
const INTERNALS =
  /node_modules|\.mjs|\.ts:\d|file:\/\/|"stack"|\bat \S+ \(|(?:Syntax|Type|Range|Reference|Zod)Error|Unexpected (?:token|end)|in JSON at|Cannot read|is not a function|invalid_type|unrecognized_keys|SQLITE|D1_ERROR/

/**
 * In locale la configurazione di produzione non ha contatori (la giurisdizione UE non è supportata da
 * workerd): chi li usa risponde così, con questo solo corpo. Altrove un 503 è un difetto.
 */
const isLocalLimit = (name: E2eInstance['name'], status: number, text: string) =>
  name === 'production' && status === 503 && text === '{"error":"unavailable"}'

/**
 * Risposte di chi ha ricevuto la richiesta e l'ha guardata: un esito, un redirect o il rifiuto di un
 * contenuto. Le altre (401, 403, 404, 405, 413, 415, 429) le dà un controllo che viene prima: se una
 * route risponde solo così, nessuna delle richieste malformate è arrivata a chi legge il corpo.
 */
const reachesHandler = (status: number) => status <= 400 || status === 422

for (const [name, output] of WORKERS) {
  test(`una richiesta malformata alle API non provoca errori del server: ${name}`, async ({
    playwright,
  }) => {
    const url = localUrl(ports[name])
    // Solo le intestazioni scritte qui: quelle comuni a tutti i test userebbero un IP solo
    const request = await playwright.request.newContext({ extraHTTPHeaders: {} })
    const routes = readRoutes(output).filter(({ path }) => path.startsWith('/api/'))
    // Se cambia il modo in cui Nitro scrive l'elenco, il test non deve passare a vuoto
    expect(routes).toEqual(
      expect.arrayContaining(Object.keys(BASE_PROBES).map((path) => ({ path, method: 'POST' }))),
    )

    const all: { route: Route; probe: ApiProbe; attempt: Attempt }[] = []
    /** Route che ricevono dati e per cui il progetto ha dichiarato come farsi accettare */
    const declared: string[] = []
    for (const route of routes) {
      const { path, method = 'POST' } = route
      const own = await projectSetup.apiProbe?.({ path, method }, { name, url })
      const probe = own ?? BASE_PROBES[path] ?? {}
      if ((own?.headers || own?.body) && !READS.includes(method)) declared.push(path)
      all.push(...attempts(route, probe).map((attempt) => ({ route, probe, attempt })))
    }
    // Le richieste crescono con le route del progetto, e il tempo massimo con loro
    test.setTimeout(180_000 + all.length * 1_000)

    const failures: string[] = []
    /** Stati ricevuti dal JSON inviato a ogni route: dicono fin dove sono arrivate le richieste */
    const reached = new Map<string, Set<number>>()
    /** Stati ricevuti da ogni richiesta con un contenuto, di qualunque tipo */
    const answered = new Map<string, Set<number>>()
    await inGroups(all, async ({ route, probe, attempt: { method, path, type, body } }) => {
      const response = await request.fetch(`${url}${path}`, {
        method,
        maxRedirects: 0,
        headers: {
          Origin: name === 'production' ? `https://${site.domain}` : url,
          // Uno per richiesta: con le raffiche esaurite non si proverebbe più nulla
          'CF-Connecting-IP': randomIp(),
          ...TIME_LIMITS,
          ...probe.headers,
          ...(type && { 'Content-Type': type }),
        },
        // Come Buffer: un testo Playwright lo correggerebbe in un JSON valido
        ...(body !== undefined && { data: Buffer.from(body as string) }),
      })
      const status = response.status()
      const text = await response.text()
      if (type === JSON_TYPE) {
        reached.set(route.path, (reached.get(route.path) ?? new Set()).add(status))
      }
      if (type) answered.set(route.path, (answered.get(route.path) ?? new Set()).add(status))
      const isRevealing = status >= 400 && INTERNALS.test(text)
      if ((status >= 500 && !isLocalLimit(name, status, text)) || isRevealing) {
        const size = body === undefined ? '' : ` ${type}, ${body.length} caratteri`
        const start = body === undefined ? '' : `: ${body.toString().slice(0, 60)}`
        failures.push(
          `${method} ${path.slice(0, 80)}${size}${start} → ${status}${isRevealing ? ', con dettagli interni' : ''}`,
        )
      }
    })
    await request.dispose()
    expect(failures).toEqual([])
    // Le richieste devono arrivare a chi legge il corpo, non fermarsi tutte ai controlli precedenti
    for (const path of Object.keys(BASE_PROBES)) {
      // Il form di contatto conta gli invii prima di leggere: in produzione si ferma lì
      const isCountedFirst = name === 'production' && path === '/api/contact'
      expect([...reached.get(path)!], path).toEqual(
        expect.arrayContaining(isCountedFirst ? [503] : [400, 413]),
      )
      expect([...reached.get(path)!], path).not.toContain(429)
    }
    // Lo stesso per le prove dichiarate dal progetto: con una sessione scaduta o un segreto sbagliato
    // ogni richiesta si fermerebbe al 401, e la prova passerebbe senza aver provato nulla. Non in
    // `production`, dove in locale i contatori non funzionano e un accesso non riesce
    if (name !== 'production') {
      const unreached = declared
        .map((path) => [path, [...(answered.get(path) ?? [])].sort()] as const)
        .filter(([, statuses]) => !statuses.some(reachesHandler))
        .map(([path, statuses]) => `${path}: solo ${statuses.join(', ')}`)
      expect(unreached, 'route con una prova dichiarata che non arrivano al gestore').toEqual([])
    }
  })
}
