/** Lo stesso build con `--env production`: gli agganci dei test e le comodità locali sono spenti. */
import { readFileSync } from 'node:fs'
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import { LOCAL_MEDIA_BASE, mediaKeys, type MediaManifest } from '../../../shared/site/media.ts'
import { site } from '../../../site/site.ts'
import { postJson } from '../support/contact.ts'
import { CLOCK_HEADER, expect, test } from '../support/fixtures.ts'

const base = localUrl(ports.production)
const Origin = `https://${site.domain}`
const challenge = { purpose: 'contact' }

test('le origini locali sono rifiutate, quella del sito no', async ({ request }) => {
  const local = await postJson(request, '/api/challenge', challenge, { base })
  expect(local.status()).toBe(403)
  const own = await postJson(request, '/api/challenge', challenge, { base, headers: { Origin } })
  // Passa il controllo dell'origine. Poi in locale si ferma con 503, perché qui i Durable Object
  // usano la giurisdizione UE, che workerd non supporta: nessun ripiego silenzioso
  expect([200, 503]).toContain(own.status())
})

test('orologio e guasti simulati non hanno effetto', async ({ request }) => {
  // /api/consent non usa i Durable Object, che in locale non supportano la giurisdizione UE
  const now = Date.now()
  const record = {
    categories: ['necessary'],
    revision: site.policyVersion,
    data: null,
    consentTimestamp: new Date(now).toISOString(),
    consentId: 'b2f0c3de-7d5b-4a43-9f0e-0d8f8a3f1c55',
    services: {},
    languageCode: 'it',
    lastConsentTimestamp: new Date(now).toISOString(),
    // Mezz'ora: abbastanza perché un computer lento non lo faccia scadere prima che arrivi al Worker,
    // meno dell'ora di cui si sposta l'orologio
    expirationTime: now + 30 * 60_000,
  }
  const headers = { Origin, [CLOCK_HEADER]: '3600000', 'x-test-fault': 'quota-store' }
  // Con l'orologio spostato di un'ora il consenso risulterebbe già scaduto
  const production = await postJson(request, '/api/consent', record, { base, headers })
  expect(production.status()).toBe(200)
  expect(production.headers()['set-cookie']).toContain('; Secure')
  const local = await postJson(request, '/api/consent', record, {
    headers: { [CLOCK_HEADER]: '3600000' },
  })
  expect(local.status()).toBe(400)
})

test('le immagini locali non sono raggiungibili', async ({ request }) => {
  const media = JSON.parse(readFileSync('site/media.json', 'utf8')) as MediaManifest
  const [first] = Object.entries(media)
  test.skip(!first, 'il progetto non ha immagini')
  const path = `${LOCAL_MEDIA_BASE}/${mediaKeys(...first!)[0]!.key}`
  expect((await request.get(`${localUrl(ports.main)}${path}`)).status()).toBe(200)
  expect((await request.get(`${base}${path}`)).status()).toBe(404)
})
