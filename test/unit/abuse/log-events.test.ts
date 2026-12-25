import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { loadSiteConfig } from '../../../modules/site/load.ts'
import {
  logEvent,
  splitNames,
  type LogEvent,
  type ProjectLogEvent,
} from '../../../server/utils/abuse/log.ts'
import {
  BASE_LOG_EVENTS,
  defineLogEvents,
  type BaseLogEvent,
} from '../../../shared/site/log-events-schema.ts'
import { logEvents as exampleEvents } from '../../fixtures/site-example/log-events.ts'
import { findLogLineProblems, findTestContent, parseLogLines } from '../../helpers/log-lines.ts'

// A runtime `logEvent` scrive solo i nomi dichiarati: qui anche quelli della configurazione fissa
vi.mock('../../../site/log-events.ts', async (importOriginal) => {
  const project = await importOriginal<typeof import('../../../site/log-events.ts')>()
  const example = await import('../../fixtures/site-example/log-events.ts')
  return { logEvents: [...project.logEvents, ...example.logEvents] }
})

/**
 * `logEvent` come lo vede un progetto che ha dichiarato gli eventi di test/fixtures/site-example.
 * Passa da `unknown` perché il vero site/log-events.ts può contenere nomi del tutto diversi
 */
type ExampleLogEvent = LogEvent<ProjectLogEvent<typeof exampleEvents>>
const logExample = logEvent as unknown as (event: ExampleLogEvent) => void

/** Il testo più lungo che la base scrive: tutti i campi di /api/consent */
const LONGEST_REASON =
  'body:categories,revision,data,consentTimestamp,consentId,services,languageCode,lastConsentTimestamp,expirationTime'

const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
const lines = () => warn.mock.calls.map(([line]) => String(line))
beforeEach(() => void warn.mockClear())

describe('eventi scritti nei log', () => {
  it('le righe della base non cambiano di un byte', () => {
    logEvent({ event: 'abuse_block', reason: 'burst', purpose: 'contact', ip: '0123456789abcdef' })
    logEvent({ event: 'abuse_block', reason: 'burst', purpose: 'altro', ip: undefined })
    logEvent({ event: 'config_error', detail: 'ALTCHA_HMAC_KEY' })
    logEvent({ event: 'config_error', detail: 'errore inatteso' })
    logEvent({ event: 'quota_store_error', purpose: 'contact', detail: 'timeout' })
    logEvent({ event: 'email_error', purpose: 'contact', detail: 'http_500' })
    logEvent({ event: 'email_cap_reached', purpose: 'contact' })
    logEvent({ event: 'dns_check_error', purpose: 'contact' })
    logEvent({ event: 'abuse_block', reason: LONGEST_REASON, purpose: 'consent' })
    // L'ordine resta quello di chi chiama
    logEvent({ detail: '', purpose: 'contact', event: 'email_error' })
    expect(lines()).toEqual([
      '{"event":"abuse_block","reason":"burst","purpose":"contact","ip":"0123456789abcdef"}',
      '{"event":"abuse_block","reason":"burst","purpose":"altro"}',
      '{"event":"config_error","detail":"ALTCHA_HMAC_KEY"}',
      '{"event":"config_error","detail":"errore inatteso"}',
      '{"event":"quota_store_error","purpose":"contact","detail":"timeout"}',
      '{"event":"email_error","purpose":"contact","detail":"http_500"}',
      '{"event":"email_cap_reached","purpose":"contact"}',
      '{"event":"dns_check_error","purpose":"contact"}',
      `{"event":"abuse_block","reason":"${LONGEST_REASON}","purpose":"consent"}`,
      '{"detail":"","purpose":"contact","event":"email_error"}',
    ])
  })

  it('un evento dichiarato dal progetto si scrive come quelli della base', () => {
    logExample({ event: 'example_service_down', purpose: 'register', detail: 'timeout' })
    logExample({ event: 'example_cleanup_done', count: 42 })
    expect(lines()).toEqual([
      '{"event":"example_service_down","purpose":"register","detail":"timeout"}',
      '{"event":"example_cleanup_done","count":42}',
    ])
  })
})

describe('ciò che i tipi non vedono si ferma a runtime', () => {
  /** Come una variabile o un `...oggetto` di cui TypeScript ha perso il controllo */
  const logUnchecked = logEvent as (event: unknown) => void

  it('un campo in più passato con ...oggetto non compare nella riga', () => {
    const body = { email: 'mario@posta.test', message: 'Buongiorno', constructor: 'x' }
    logExample({ event: 'example_service_down', ...body, purpose: 'register' })
    expect(lines()).toEqual(['{"event":"example_service_down","purpose":"register"}'])
  })

  it.each([
    ['un oggetto', { email: 'mario@posta.test' }],
    ['un elenco', ['mario@posta.test']],
    ['un numero', 3_331_234_567],
    ['null', null],
    ['un BigInt, che JSON.stringify rifiuta', 1n],
    ['un oggetto con toJSON', { toJSON: () => 'mario@posta.test' }],
  ])('un campo testuale con %s viene scartato', (_, value) => {
    logUnchecked({ event: 'email_error', reason: value, purpose: 'contact', detail: value })
    expect(lines()).toEqual(['{"event":"email_error","purpose":"contact"}'])
  })

  it.each(['203.0.113.7', '2001:db8::1', '0123456789ABCDEF', '0123456789abcdef0', ''])(
    'in ip va solo l’impronta di hashForLog, non "%s"',
    (ip) => {
      logEvent({ event: 'abuse_block', reason: 'burst', ip })
      expect(lines()).toEqual(['{"event":"abuse_block","reason":"burst"}'])
    },
  )

  it('un testo troppo lungo è sostituito per intero, non accorciato', () => {
    logEvent({ event: 'email_error', detail: 'a'.repeat(300) })
    logEvent({ event: 'email_error', detail: `mario@posta.test ${'a'.repeat(284)}` })
    expect(lines()).toEqual([
      `{"event":"email_error","detail":"${'a'.repeat(300)}"}`,
      '{"event":"email_error","detail":"[oltre 300 caratteri]"}',
    ])
  })

  it('un testo non può spezzare la riga né aggiungerne una finta', () => {
    // Oltre a \n e \r, i separatori di riga Unicode: JSON.stringify li lascia come sono
    const text = ['\n', '\r', '\u0085', '\u2028', '\u2029']
      .map((separator) => `a${separator}{"event":"abuse_block","reason":"finta"}`)
      .join('')
    logEvent({ event: 'email_error', detail: text })
    const [line] = lines()
    expect(line).not.toMatch(/[\n\r\u0085\u2028\u2029]/)
    expect(parseLogLines(line!)).toEqual([{ event: 'email_error', detail: text }])
  })

  it.each([0, 1, 42, Number.MAX_SAFE_INTEGER])('count accetta %s', (count) => {
    logExample({ event: 'example_cleanup_done', count })
    expect(lines()).toEqual([`{"event":"example_cleanup_done","count":${count}}`])
  })

  it.each([
    1.5,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
    '42',
    42n,
    [42],
    null,
    true,
  ])('count rifiuta %s', (count) => {
    logUnchecked({ event: 'example_cleanup_done', count, purpose: 'cron' })
    expect(lines()).toEqual(['{"event":"example_cleanup_done","purpose":"cron"}'])
  })

  it.each([
    ['un nome mai dichiarato', { event: 'evento_mai_dichiarato', detail: 'mario@posta.test' }],
    ['un dato personale come nome', { event: 'mario@posta.test' }],
    ['un nome che ogni oggetto eredita', { event: 'constructor' }],
    ['un nome che non è testo', { event: ['abuse_block'] }],
    ['nessun nome', { detail: 'mario@posta.test' }],
    ['null', null],
    ['undefined', undefined],
    ['un testo', 'mario@posta.test'],
  ])('%s: una riga fissa, senza ciò che è arrivato e senza errori', (_, event) => {
    expect(() => logUnchecked(event)).not.toThrow()
    expect(lines()).toEqual(['{"event":"undeclared_event"}'])
    // Nei test e2e quella riga è un errore: il difetto non resta nascosto
    expect(findLogLineProblems(parseLogLines(lines()[0]!)[0]!, exampleEvents)).toHaveLength(1)
  })

  it.each([
    [
      'un campo che lancia un errore quando viene letto',
      {
        event: 'email_error',
        get detail(): string {
          throw new Error('mario@posta.test')
        },
      },
    ],
    [
      'un oggetto che non si lascia leggere',
      new Proxy(
        {},
        {
          ownKeys() {
            throw new Error('mario@posta.test')
          },
        },
      ),
    ],
  ])('%s: la stessa riga fissa, e la richiesta non fallisce', (_, event) => {
    expect(() => logUnchecked(event)).not.toThrow()
    expect(lines()).toEqual(['{"event":"undeclared_event"}'])
  })

  it('un nome ereditato da Object.prototype non vale come nome dell’evento', () => {
    const prototype = Object.prototype as { event?: string }
    prototype.event = 'email_error'
    try {
      logUnchecked({ detail: 'mario@posta.test' })
    } finally {
      delete prototype.event
    }
    expect(lines()).toEqual(['{"event":"undeclared_event"}'])
  })
})

describe('un elenco di nomi che non sta in un solo testo', () => {
  const name = (index: number) => `VARIABILE_DEL_PROGETTO_${String(index).padStart(2, '0')}`

  it('se sta nel limite resta un testo solo, uguale a prima', () => {
    expect(splitNames(['ALTCHA_HMAC_KEY'])).toEqual(['ALTCHA_HMAC_KEY'])
    expect(splitNames(['ALTCHA_HMAC_KEY', 'LOG_HMAC_KEY'])).toEqual([
      'ALTCHA_HMAC_KEY,LOG_HMAC_KEY',
    ])
    expect(splitNames([])).toEqual([''])
    // Con le due virgole sono 300 caratteri esatti: ancora un testo solo
    const atLimit = ['A'.repeat(99), 'B'.repeat(99), 'C'.repeat(100)]
    expect(splitNames(atLimit)).toEqual([atLimit.join(',')])
    expect(splitNames([...atLimit.slice(0, 2), 'C'.repeat(101)])).toHaveLength(2)
  })

  it('oltre il limite si divide tra un nome e l’altro, senza perderne nessuno', () => {
    const names = Array.from({ length: 40 }, (_, index) => name(index))
    const parts = splitNames(names)
    expect(parts).toHaveLength(4)
    expect(parts.flatMap((part) => part.split(','))).toEqual(names)
    parts.forEach((detail) => logEvent({ event: 'config_error', detail }))
    expect(lines().join('')).not.toContain('oltre 300 caratteri')
    expect(lines()).toEqual(parts.map((detail) => `{"event":"config_error","detail":"${detail}"}`))
  })

  it('un solo nome oltre il limite non è un nome: logEvent lo sostituisce come ogni altro testo', () => {
    const parts = splitNames(['PRIMA', 'x'.repeat(301), 'DOPO'])
    expect(parts).toEqual(['PRIMA', 'x'.repeat(301), 'DOPO'])
    parts.forEach((detail) => logEvent({ event: 'config_error', detail }))
    expect(lines()[1]).toBe('{"event":"config_error","detail":"[oltre 300 caratteri]"}')
  })
})

// Prove di tipo: le verifica `yarn typecheck`, che fallisce anche se un errore atteso non c'è più.
// Le chiamate sbagliate stanno in funzioni mai eseguite
describe('nomi e campi ammessi dai tipi', () => {
  it('solo gli eventi della base e quelli dichiarati', () => {
    expectTypeOf<ExampleLogEvent['event']>().toEqualTypeOf<
      BaseLogEvent | 'example_service_down' | 'example_cleanup_done'
    >()
    void (() => {
      // @ts-expect-error: nome che nessuno ha dichiarato
      logEvent({ event: 'evento_mai_dichiarato' })
      // @ts-expect-error: come sopra, in un progetto con eventi propri
      logExample({ event: 'evento_mai_dichiarato' })
    })
  })

  it('un elenco senza nomi precisi non apre i log a qualunque nome', () => {
    expectTypeOf<ProjectLogEvent<readonly string[]>>().toEqualTypeOf<never>()
    expectTypeOf<ProjectLogEvent<readonly []>>().toEqualTypeOf<never>()
    // Vale anche per il vero site/log-events.ts, qualunque cosa contenga
    expectTypeOf<string>().not.toExtend<LogEvent['event']>()
  })

  it('nessun campo in più, nemmeno per gli eventi del progetto', () => {
    expectTypeOf<keyof ExampleLogEvent>().toEqualTypeOf<
      'event' | 'reason' | 'purpose' | 'ip' | 'detail' | 'count'
    >()
    void (() => {
      // @ts-expect-error: `email` non è un campo dei log
      logExample({ event: 'example_service_down', email: 'mario@posta.test' })
      // @ts-expect-error: un numero scritto come testo
      logExample({ event: 'example_cleanup_done', count: '42' })
    })
  })

  it('un nome della base non si può dichiarare di nuovo', () => {
    void (() => {
      // @ts-expect-error: è già un evento della base
      defineLogEvents(['example_service_down', 'abuse_block'])
      // @ts-expect-error: lo scrive server/error-handler.ts
      defineLogEvents(['server_error'])
    })
  })
})

describe('eventi dichiarati in site/log-events.ts', () => {
  it('si leggono con il resto della configurazione, controllata da yarn lint e dal build', async () => {
    // vitest.config.ts imposta SITE_DIR=test/fixtures/site-example
    expect((await loadSiteConfig(process.cwd())).logEvents).toEqual(exampleEvents)
  })
})

describe('righe lette dai log dei test e2e', () => {
  const problemsOf = (line: Record<string, unknown>) => findLogLineProblems(line, exampleEvents)

  it('si leggono tutte, in qualunque ordine siano i campi e con i colori di Wrangler', () => {
    const log = [
      '[wrangler:info] Ready on http://127.0.0.1:8787',
      '\u001B[33m{"event":"example_cleanup_done","detail":"{a} }"}\u001B[0m',
      '{"detail":"mario@posta.test","event":"example_service_down"}',
      '',
    ].join('\n')
    expect(parseLogLines(log)).toEqual([
      { event: 'example_cleanup_done', detail: '{a} }' },
      { event: 'example_service_down', detail: 'mario@posta.test' },
    ])
  })

  it('riconosce i dati finti dei test e il messaggio di prova, anche tagliato', () => {
    const leaks = [
      '198.51.100.7',
      '2001:db8::1',
      'anna@posta.test',
      'Anna Verdi',
      'valore-finto-valore-finto-',
      'Buongiorno, vorrei un preventivo.',
      'Buongiorno, vorrei',
      'orrei un preventivo.',
    ]
    for (const leak of leaks) {
      const log = `[wrangler:info] POST /api/contact 200 OK (9ms)\n{"event":"email_error","detail":"${leak}"}`
      expect(findTestContent(log), leak).not.toEqual([])
    }
    // Anche in ciò che scrive Wrangler, non solo negli eventi
    expect(findTestContent('✘ [ERROR] Uncaught: Buongiorno, vorrei un preventivo.')).not.toEqual([])
  })

  it('non scambia per il messaggio di prova l’indirizzo di una pagina o di un endpoint', () => {
    // Un progetto con /it/preventivo e /api/preventivo: l'indirizzo compare nelle righe di Wrangler,
    // anche dopo lo stato, e nello scopo degli eventi
    const log = [
      '[wrangler:info] GET /it/preventivo 200 OK (12ms)',
      '[wrangler:info] GET /api/preventivo 404 Page not found: /api/preventivo (3ms)',
      '[wrangler:info] POST /api/preventivo 415 Unsupported Media Type (8ms)',
      '{"event":"abuse_block","reason":"burst","purpose":"/api/preventivo","ip":"0123456789abcdef"}',
      '{"event":"abuse_block","reason":"burst","purpose":"pages:preventivo","ip":"0123456789abcdef"}',
    ].join('\n')
    expect(findTestContent(log)).toEqual([])
  })

  it('una riga con un evento che non si riesce a leggere è un errore, non viene saltata', () => {
    expect(() => parseLogLines('{"event":"example_cleanup_done","detail":')).toThrow()
  })

  it('accetta le righe corrette della base e del progetto', () => {
    for (const event of [...BASE_LOG_EVENTS, ...exampleEvents]) {
      const line = {
        event,
        reason: 'quota:contactPerIp',
        purpose: '/api/contact',
        detail: 'http_401',
      }
      expect(problemsOf({ ...line, ip: '0123456789abcdef', count: 42 })).toEqual([])
    }
  })

  it.each([
    ['un nome non dichiarato', { event: 'evento_mai_dichiarato' }],
    ['un campo in più', { event: 'example_cleanup_done', user: 'mario' }],
    ['un campo che ogni oggetto eredita', { event: 'example_cleanup_done', constructor: 'x' }],
    ['un valore che non è testo', { event: 'example_cleanup_done', detail: { a: 1 } }],
    ['un conteggio scritto come testo', { event: 'example_cleanup_done', count: '42' }],
    ['un conteggio negativo', { event: 'example_cleanup_done', count: -1 }],
    ['un conteggio decimale', { event: 'example_cleanup_done', count: 1.5 }],
    ['un IP in chiaro', { event: 'example_cleanup_done', ip: '203.0.113.7' }],
    ['un IPv4 nel dettaglio', { event: 'example_cleanup_done', detail: 'da 203.0.113.7' }],
    ['un IPv6 nel dettaglio', { event: 'example_cleanup_done', detail: '2001:db8::1' }],
    ['un IPv6 che inizia con i due punti', { event: 'example_cleanup_done', detail: '::1' }],
    ['un IPv6 per esteso', { event: 'example_cleanup_done', detail: '2001:db8:0:1:2:3:4:5' }],
    ['un’email nel dettaglio', { event: 'example_cleanup_done', detail: 'mario@posta.test' }],
  ])('segnala %s, senza ripeterne il valore', (_, line) => {
    const problems = problemsOf(line)
    expect(problems).toHaveLength(1)
    expect(problems[0]).not.toMatch(/mario|203\.|2001:/)
  })
})
