import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { loadSiteConfig } from '../../../modules/site/load.ts'
import { logEvent, type LogEvent, type ProjectLogEvent } from '../../../server/utils/abuse/log.ts'
import {
  BASE_LOG_EVENTS,
  defineLogEvents,
  type BaseLogEvent,
} from '../../../shared/site/log-events-schema.ts'
import { logEvents as exampleEvents } from '../../fixtures/site-example/log-events.ts'
import { findLogLineProblems, parseLogLines } from '../../helpers/log-lines.ts'

/**
 * `logEvent` come lo vede un progetto che ha dichiarato gli eventi di test/fixtures/site-example.
 * Passa da `unknown` perché il vero site/log-events.ts può contenere nomi del tutto diversi
 */
type ExampleLogEvent = LogEvent<ProjectLogEvent<typeof exampleEvents>>
const logExample = logEvent as unknown as (event: ExampleLogEvent) => void

const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
const lines = () => warn.mock.calls.map(([line]) => String(line))
beforeEach(() => void warn.mockClear())

describe('eventi scritti nei log', () => {
  it('le righe della base non cambiano di un byte', () => {
    logEvent({ event: 'abuse_block', reason: 'burst', purpose: 'contact', ip: '0123456789abcdef' })
    logEvent({ event: 'abuse_block', reason: 'burst', purpose: 'altro', ip: undefined })
    logEvent({ event: 'config_error', detail: 'ALTCHA_HMAC_KEY' })
    expect(lines()).toEqual([
      '{"event":"abuse_block","reason":"burst","purpose":"contact","ip":"0123456789abcdef"}',
      '{"event":"abuse_block","reason":"burst","purpose":"altro"}',
      '{"event":"config_error","detail":"ALTCHA_HMAC_KEY"}',
    ])
  })

  it('un evento dichiarato dal progetto si scrive come quelli della base', () => {
    logExample({ event: 'example_service_down', purpose: 'register', detail: 'timeout' })
    logExample({ event: 'example_cleanup_done' })
    expect(lines()).toEqual([
      '{"event":"example_service_down","purpose":"register","detail":"timeout"}',
      '{"event":"example_cleanup_done"}',
    ])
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
      'event' | 'reason' | 'purpose' | 'ip' | 'detail'
    >()
    void (() => {
      // @ts-expect-error: `email` non è un campo dei log
      logExample({ event: 'example_service_down', email: 'mario@posta.test' })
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
      expect(problemsOf({ ...line, ip: '0123456789abcdef' })).toEqual([])
    }
  })

  it.each([
    ['un nome non dichiarato', { event: 'evento_mai_dichiarato' }],
    ['un campo in più', { event: 'example_cleanup_done', user: 'mario' }],
    ['un campo che ogni oggetto eredita', { event: 'example_cleanup_done', constructor: 'x' }],
    ['un valore che non è testo', { event: 'example_cleanup_done', detail: { a: 1 } }],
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
