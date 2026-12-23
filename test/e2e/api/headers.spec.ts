import { readFileSync } from 'node:fs'
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import { LOCAL_MEDIA_BASE, mediaKeys, type MediaManifest } from '../../../shared/site/media.ts'
import { security } from '../../../site/security.ts'
import { site } from '../../../site/site.ts'
import { FIXTURE_SERVICE } from '../../fixtures/site-variant/names.ts'
import { expect, test } from '../support/fixtures.ts'
import { postJson } from '../support/contact.ts'
import { readSitemaps } from '../support/sitemap.ts'

/** Servita come file, con le intestazioni di `_headers` */
const STATIC_PAGE = '/it'
/**
 * Renderizzata dal Worker, con le intestazioni messe dal codice. Per le richieste di questi test una
 * pagina inesistente lo è sempre, anche in un sito tutto prerenderizzato. Per chi naviga dipende da
 * `not_found_handling` in wrangler.jsonc: con "404-page" il browser riceve il 404 statico, perché
 * Cloudflare non passa al Worker le richieste con `Sec-Fetch-Mode: navigate`
 */
const WORKER_PAGE = '/it/pagina-inesistente'

/** Le uniche differenze ammesse tra le due strade. Ogni altra intestazione deve essere uguale */
const EXPECTED_DIFFERENCES = [
  // Identificano il file: una pagina creata al momento non li ha
  'etag',
  'cf-cache-status',
  // Le pagine statiche si riconvalidano a ogni visita, quelle del Worker non si conservano
  'cache-control',
  // Stesso tipo, scritto con o senza uno spazio
  'content-type',
  // La lingua visitata, ricordata solo dal Worker (cookie tecnico, nel registro)
  'set-cookie',
  // Indicazioni di @nuxtjs/robots: valgono quanto la loro assenza
  'x-robots-tag',
  // Aggiunta da Nitro alle pagine di errore; per tutte vale già `frame-ancestors 'none'` della CSP
  'x-frame-options',
  // Scritte dal server HTTP di Wrangler
  'content-length',
  'transfer-encoding',
  'content-encoding',
  'date',
  'vary',
]

const CSP = 'content-security-policy'
const media = JSON.parse(readFileSync('site/media.json', 'utf8')) as MediaManifest
const names = Object.keys(security.headers).map((name) => name.toLowerCase())

/** Toglie gli hash, l'unica parte che può cambiare da una pagina all'altra. */
function parseCsp(csp = ''): Record<string, string[]> {
  return Object.fromEntries(
    csp.split('; ').map((directive) => {
      const [name = '', ...values] = directive.split(' ')
      return [name, values.filter((value) => !value.startsWith("'sha256-"))]
    }),
  )
}

const comparable = (headers: Record<string, string>) => ({
  ...Object.fromEntries(
    Object.entries(headers).filter(([name]) => !EXPECTED_DIFFERENCES.includes(name)),
  ),
  [CSP]: parseCsp(headers[CSP]),
})

test('le pagine statiche e quelle del Worker hanno le stesse intestazioni', async ({ request }) => {
  const staticHeaders = (await request.get(STATIC_PAGE)).headers()
  const workerHeaders = (await request.get(WORKER_PAGE)).headers()
  expect(comparable(workerHeaders)).toEqual(comparable(staticHeaders))
  expect(Object.keys(staticHeaders)).toEqual(expect.arrayContaining([...names, CSP]))
  // Le due pagine arrivano davvero da strade diverse
  expect(staticHeaders).toHaveProperty('etag')
  expect(workerHeaders).not.toHaveProperty('etag')
})

test('anche le risposte riuscite del Worker hanno le stesse intestazioni', async ({ request }) => {
  // Negli errori il Worker riscrive tutte le intestazioni; nelle risposte riuscite conserva quelle
  // messe durante la richiesta. Sono due percorsi del codice: si confrontano entrambi
  const staticHeaders = (await request.get(STATIC_PAGE)).headers()
  const api = await postJson(request, '/api/challenge', { purpose: 'contact' })
  expect(api.status()).toBe(200)
  expect(api.headers()).not.toHaveProperty('etag')
  expect(comparable(api.headers())).toEqual(comparable(staticHeaders))
})

test('le intestazioni sono quelle di site/security.ts', async ({ request }) => {
  const headers = (await request.get(STATIC_PAGE)).headers()
  for (const [name, value] of Object.entries(security.headers)) {
    expect(headers[name.toLowerCase()]).toBe(value)
  }
  const csp = parseCsp(headers[CSP])
  expect(csp['script-src']).toEqual(["'self'"])
  expect(csp['object-src']).toEqual(["'none'"])
  expect(csp['frame-ancestors']).toEqual(["'none'"])
  expect(headers[CSP]).not.toContain('unsafe-eval')
  expect(headers[CSP]?.match(/unsafe-inline/g)).toHaveLength(1)
})

for (const [label, path, status] of [
  ['API', '/api/inesistente', 404],
  ['pagina inesistente', '/it/inesistente', 404],
  ['file mancante', '/_nuxt/inesistente.js', 404],
  // Senza il controllo in server/worker-entry.ts il modulo della sitemap risponderebbe 500
  ['sitemap inesistente', '/__sitemap__/inesistente.xml', 404],
  ['immagine', '/_media/img/inesistente.0000000000000000/320.avif', 404],
  ['pagina iniziale', '/', site.rootPage === 'worker' ? 302 : 200],
  ['robots.txt', '/robots.txt', 200],
] as const) {
  test(`intestazioni di sicurezza anche su: ${label}`, async ({ request }) => {
    const response = await request.get(path, { maxRedirects: 0 })
    expect(response.status()).toBe(status)
    const headers = response.headers()
    // Il valore, non solo la presenza: Nitro mette intestazioni proprie su errori e redirect
    for (const [name, value] of Object.entries(security.headers)) {
      expect(headers[name.toLowerCase()], name).toBe(value)
    }
    expect(headers[CSP]).toContain("default-src 'self'")
    // Nessuna intestazione CORS di default
    expect(headers).not.toHaveProperty('access-control-allow-origin')
  })
}

test('nessuna risposta dice con quale software è fatto il sito', async ({ request }) => {
  // /it/contatti: nella base è renderizzata dal Worker a ogni visita, dove Nuxt scrive X-Powered-By
  for (const path of [STATIC_PAGE, WORKER_PAGE, '/it/contatti', '/api/inesistente']) {
    const headers = (await request.get(path)).headers()
    expect(headers, path).not.toHaveProperty('x-powered-by')
  }
})

test('cache: lunga per i file con hash, mai per API ed errori', async ({ request }) => {
  const html = await (await request.get(STATIC_PAGE)).text()
  const asset = /\/_nuxt\/[\w-]+\.js/.exec(html)![0]
  expect((await request.get(asset)).headers()['cache-control']).toMatch(
    /max-age=31536000, immutable/,
  )
  // Una sola durata: Cloudflare unirebbe quelle di due regole che valgono per lo stesso file
  const latest = (await request.get('/_nuxt/builds/latest.json')).headers()['cache-control']
  expect(latest?.match(/max-age/g)).toHaveLength(1)
  expect(latest).toContain('max-age=1,')
  for (const [name, image] of Object.entries(media).slice(0, 1)) {
    const response = await request.get(`${LOCAL_MEDIA_BASE}/${mediaKeys(name, image)[0]!.key}`)
    expect(response.status()).toBe(200)
    expect(response.headers()['cache-control']).toMatch(/immutable/)
  }
  expect((await request.get('/_nuxt/inesistente.js')).headers()['cache-control']).toBe('no-store')
  expect((await request.get('/api/inesistente')).headers()['cache-control']).toBe('no-store')
  const api = await postJson(request, '/api/challenge', { purpose: 'contact' })
  expect(api.headers()['cache-control']).toBe('no-store')
})

test('sitemap multilingua e robots', async ({ request }) => {
  const content = await readSitemaps(request)
  for (const path of ['/it', '/en', '/it/contatti', '/en/contact']) {
    expect(content).toMatch(new RegExp(`<loc>https://[^<]+${path}</loc>`))
  }
  expect(content).toContain('hreflang="x-default"')
})

test.describe('origine e CSP con servizi esterni dichiarati', () => {
  test('la CSP si estende da sola con i domini in site/site.ts', async ({ request }) => {
    for (const path of [STATIC_PAGE, WORKER_PAGE]) {
      const headers = (await request.get(`${localUrl(ports.variant)}${path}`)).headers()
      expect(parseCsp(headers[CSP])['script-src']).toEqual(["'self'", FIXTURE_SERVICE.origin])
    }
  })
})
