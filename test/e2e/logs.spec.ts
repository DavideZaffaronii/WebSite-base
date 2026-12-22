import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

test('nei log dei Worker non ci sono IP, email né contenuti', () => {
  for (const name of ['main', 'variant', 'production']) {
    const log = readFileSync(`.wrangler/e2e/${name}.log`, 'utf8')
    expect(log).not.toMatch(/2001:db8|198\.51\.100|posta\.test|senza-posta|inesistente\.test/)
    expect(log).not.toMatch(/Anna|preventivo|Occulta|valore-finto/)
  }
  const main = readFileSync('.wrangler/e2e/main.log', 'utf8')
  const events = [...main.matchAll(/\{"event":.*?\}/g)].map(
    ([json]) => JSON.parse(json) as Record<string, string>,
  )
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
