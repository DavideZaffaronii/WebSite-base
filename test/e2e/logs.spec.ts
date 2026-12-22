import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { logEvents } from '../../site/log-events.ts'
import { findLogLineProblems, parseLogLines } from '../helpers/log-lines.ts'

const readLog = (name: string) => readFileSync(`.wrangler/e2e/${name}.log`, 'utf8')

test('nei log dei Worker non ci sono IP, email né contenuti', () => {
  for (const name of ['main', 'variant', 'production']) {
    const log = readLog(name)
    expect(log).not.toMatch(/2001:db8|198\.51\.100|posta\.test|senza-posta|inesistente\.test/)
    expect(log).not.toMatch(/Anna|preventivo|Occulta|valore-finto/)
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
  expect(events.filter(({ event }) => event === 'quota_store_error')).toHaveLength(2)
  for (const { ip } of events) if (ip) expect(ip).toMatch(/^[0-9a-f]{16}$/)
})

test('ogni riga di logEvent ha un evento dichiarato e solo i campi ammessi, anche per il progetto', () => {
  for (const name of ['main', 'variant', 'production']) {
    const events = parseLogLines(readLog(name))
      // La scrive server/error-handler.ts senza passare da logEvent, con campi suoi
      .filter(({ event }) => event !== 'server_error')
    expect(events.length, name).toBeGreaterThan(0)
    expect(
      events.flatMap((line) => findLogLineProblems(line, logEvents)),
      name,
    ).toEqual([])
  }
})
