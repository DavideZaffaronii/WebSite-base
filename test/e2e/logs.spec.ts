import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { logEvents } from '../../site/log-events.ts'
import type { ProvokedServerError } from '../../scripts/lib/e2e-setup.ts'
import { FIXTURE_FAULT } from '../fixtures/site-variant/names.ts'
import { findLogLineProblems, parseLogLines } from '../helpers/log-lines.ts'
import { projectSetup } from './project-setup.ts'

const WORKERS = ['main', 'variant', 'production'] as const
const readLog = (name: string) => readFileSync(`.wrangler/e2e/${name}.log`, 'utf8')
/** Scopi degli endpoint della base: server/api/{contact,challenge,consent}.post.ts */
const BASE_PURPOSES = ['contact', 'challenge', 'consent']

test('nei log dei Worker non ci sono IP, email né contenuti', () => {
  for (const name of WORKERS) {
    const log = readLog(name)
    expect(log).not.toMatch(/2001:db8|198\.51\.100|posta\.test|senza-posta|inesistente\.test/)
    // Nomi e valori finti dei test: da nessuna parte
    expect(log).not.toMatch(/Anna|Occulta|valore-finto/)
    // Una parola del messaggio di prova, che un progetto può avere nell'indirizzo di una pagina
    // (/it/preventivo): solo per questa non conta il percorso visitato, che scrive Wrangler
    const withoutPaths = log.replace(/(\[wrangler:info\] [A-Z]+ )\/[^\s?]*/g, '$1')
    expect(withoutPaths).not.toMatch(/preventivo/)
  }
  const events = parseLogLines(readLog('main'))
  const reasons = new Set(events.map(({ reason }) => reason))
  for (const reason of [
    'honeypot',
    'altcha:replay',
    'form:too_fast',
    'quota:contactPerIp',
    'burst',
  ]) {
    expect(reasons).toContain(reason)
  }
  // Guasti che nessun test ha simulato: un controllo saltato in silenzio falserebbe gli altri esiti
  expect(events.filter(({ event }) => event === 'dns_check_error')).toEqual([])
  // Solo i due di abuse.spec.ts sul form di contatto, nessuno sugli altri endpoint della base. Un
  // endpoint del progetto ha i suoi, con il suo scopo
  const baseFaults = events.filter(
    ({ event, purpose }) =>
      event === 'quota_store_error' && BASE_PURPOSES.includes(String(purpose)),
  )
  expect(baseFaults.map(({ purpose }) => purpose)).toEqual(['contact', 'contact'])
  for (const { ip } of events) if (ip) expect(ip).toMatch(/^[0-9a-f]{16}$/)
})

test('ogni riga di logEvent ha un evento dichiarato e solo i campi ammessi, anche per il progetto', () => {
  for (const name of WORKERS) {
    const events = parseLogLines(readLog(name))
      // La scrive server/error-handler.ts senza passare da logEvent, con campi suoi: ha il suo test qui sotto
      .filter(({ event }) => event !== 'server_error')
    expect(events.length, name).toBeGreaterThan(0)
    expect(
      events.flatMap((line) => findLogLineProblems(line, logEvents)),
      name,
    ).toEqual([])
  }
})

/** Quelli della base li provoca server-error.spec.ts, nel build alternativo */
const PROVOKED: ProvokedServerError[] = [
  {
    worker: 'variant',
    path: '/:x',
    type: FIXTURE_FAULT.type,
    count: FIXTURE_FAULT.accepts.length,
  },
  ...(projectSetup.provokedServerErrors ?? []),
]

test('nessun errore del server, a parte quelli provocati da un test', () => {
  for (const name of WORKERS) {
    const log = readLog(name)
    const errors = parseLogLines(log).filter(({ event }) => event === 'server_error')
    const missing = PROVOKED.filter(({ worker }) => worker === name).flatMap(
      ({ path, type, count }) => Array.from({ length: count }, () => ({ path, type })),
    )
    // Ogni riga ne giustifica una sola. Quelle che restano si mostrano intere: `stack` dice dov'è il difetto
    const unexpected = errors.filter((line) => {
      const index = missing.findIndex(({ path, type }) => path === line.path && type === line.type)
      if (index !== -1) missing.splice(index, 1)
      return index === -1
    })
    expect(
      unexpected,
      `${name}: errori del server non dichiarati. Se un test li provoca apposta: provokedServerErrors in test/e2e/project-setup.ts`,
    ).toEqual([])
    expect(missing, `${name}: provocati, ma senza la loro riga`).toEqual([])
    // Un errore fuori da Nitro (es. in server/worker-entry.ts) non passa dal gestore: lo scrive Wrangler
    expect(log.split('\n').filter((line) => line.includes('wrangler:error'))).toEqual([])
  }
})
