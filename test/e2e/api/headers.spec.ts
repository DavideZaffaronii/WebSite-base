import { readFileSync } from 'node:fs'
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import { navigationsReachWorker } from '../../../scripts/lib/read-wrangler.ts'
import { LOCALE_COOKIE_NAME } from '../../../shared/site/cookies.ts'
import { LOCAL_MEDIA_BASE, mediaKeys, type MediaManifest } from '../../../shared/site/media.ts'
import { security } from '../../../site/security.ts'
import { site } from '../../../site/site.ts'
import {
  FIXTURE_CACHE,
  FIXTURE_PAGES,
  FIXTURE_SERVICE,
  INJECTED_CODE,
} from '../../fixtures/site-variant/names.ts'
import { site as variantSite } from '../../fixtures/site-variant/site.ts'
import { readAnswerer } from '../../helpers/answerer.ts'
import {
  UNDECLARED_CACHE,
  cacheOf,
  expectedCache,
  expectedFileCache,
  outputOf,
  workerUnlessStatic,
} from '../support/answerer.ts'
import { CSP, expectDeclaredCsp, hashOf, parseCsp } from '../support/csp.ts'
import { expect, test } from '../support/fixtures.ts'
import { postJson } from '../support/contact.ts'
import { readSitemaps, sitemapPaths } from '../support/sitemap.ts'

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
  // Le pagine statiche, uguali per tutti, si riconvalidano a ogni visita. Quelle del Worker possono
  // contenere i dati di chi le chiede e non si conservano: i due valori si controllano più sotto
  'cache-control',
  // Stesso tipo, scritto con o senza uno spazio
  'content-type',
  // `noindex` sugli errori del Worker; sulle pagine riuscite valgono quanto la loro assenza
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

const media = JSON.parse(readFileSync('site/media.json', 'utf8')) as MediaManifest
const names = Object.keys(security.headers).map((name) => name.toLowerCase())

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
  expectDeclaredCsp(headers[CSP], site)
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
    expectDeclaredCsp(headers[CSP], site)
    // Nessuna intestazione CORS di default
    expect(headers).not.toHaveProperty('access-control-allow-origin')
  })
}

test('nessuna risposta dice con quale software è fatto il sito', async ({ request }) => {
  // Nella base /it/contatti è resa dal Worker a ogni visita, dove Nuxt scrive X-Powered-By
  workerUnlessStatic('main', '/it/contatti')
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
  expect((await request.get('/api/inesistente')).headers()['cache-control']).toBe('no-store')
  const api = await postJson(request, '/api/challenge', { purpose: 'contact' })
  expect(api.headers()['cache-control']).toBe('no-store')
})

// Le pagine di prova sono della base, quelle della sitemap del progetto: può dichiarare per loro un
// Cache-Control diverso, ma una pagina resa dal Worker non deve mai uscirne senza
for (const [name, fixtures] of [
  ['main', []],
  ['variant', [FIXTURE_PAGES.spa, FIXTURE_PAGES.injected].map((path) => `/it/${path}`)],
] as const) {
  test(`cache: le pagine rese dal Worker non si conservano, quelle statiche non cambiano: ${name}`, async ({
    request,
  }) => {
    const server = localUrl(ports[name])
    const paths = await sitemapPaths(request, server)
    test.setTimeout(180_000 + paths.length * 1_000)
    const read = async (path: string, status = 200) => {
      const response = await request.get(`${server}${path}`, { maxRedirects: 0 })
      expect(response.status(), path).toBe(status)
      return response.headers()
    }
    const get = async (path: string, status = 200) => cacheOf(await read(path, status))
    const { worker, file } = UNDECLARED_CACHE
    expect(readAnswerer(outputOf(name), STATIC_PAGE)).toBe('file')
    expect(await get(STATIC_PAGE)).toEqual(file)
    for (const path of paths) {
      // Si guarda il build e non l'etag: può averlo anche una pagina del Worker, es. con `swr`
      const isFile = readAnswerer(outputOf(name), path) === 'file'
      const headers = await read(path)
      if (isFile) {
        expect(cacheOf(headers), path).toEqual(expectedFileCache(name, path))
        continue
      }
      expect(headers['cache-control'], path).toBeTruthy()
      // Qui basta un valore qualsiasi, perché lo sceglie il progetto. Se però ha risposto un file, è
      // answerer.ts a non aver riconosciuto l'indirizzo, e un valore sbagliato passerebbe per una
      // scelta. `cf-cache-status` lo scrive solo chi serve i file: il Worker di prova non ha una cache
      expect(headers, `${path}: per il build la crea il Worker`).not.toHaveProperty(
        'cf-cache-status',
      )
    }
    for (const path of fixtures) {
      const answerer = workerUnlessStatic(name, path)
      expect(await get(path), path).toEqual(expectedCache(name, path, answerer))
    }
    expect(await get(WORKER_PAGE, 404)).toEqual(worker)
    // "/" è un redirect del Worker o un file, secondo rootPage
    const isWorkerRoot = (name === 'main' ? site : variantSite).rootPage === 'worker'
    expect(await get('/', isWorkerRoot ? 302 : 200)).toEqual(
      isWorkerRoot ? { ...worker, isHtml: expect.any(Boolean) } : file,
    )
  })
}

test('cache: una route può dichiarare la propria, e il predefinito vale per ogni contenuto', async ({
  request,
}) => {
  const get = async (path: string, status: number) => {
    const response = await request.get(`${localUrl(ports.variant)}${path}`, { maxRedirects: 0 })
    expect(response.status(), path).toBe(status)
    return response.headers()
  }
  const { page, moved, movedCached, workerPage, workerMoved, file, declared } = FIXTURE_CACHE
  expect((await get(page, 200))['cache-control']).toBe(declared)
  expect((await get(movedCached, 301))['cache-control']).toBe(declared)
  // Senza una dichiarazione loro: stessa pagina in un'altra lingua, stesso redirect
  const undeclaredPage = page.replace('/en/', '/it/')
  expect(cacheOf(await get(undeclaredPage, 200))).toEqual(
    expectedCache('variant', undeclaredPage, workerUnlessStatic('variant', undeclaredPage)),
  )
  expect(cacheOf(await get(moved, 301))).toEqual(
    expectedCache('variant', moved, workerUnlessStatic('variant', moved, 'redirects')),
  )
  // Queste due le scrive sempre il Worker, anche in un progetto tutto statico: qui nessuna alternativa
  for (const [path, status] of [
    [workerPage, 200],
    [workerMoved, 301],
  ] as const) {
    expect(readAnswerer(outputOf('variant'), path), path).toBe('worker')
    expect(cacheOf(await get(path, status)), path).toEqual(UNDECLARED_CACHE.worker)
  }
  // Non è una pagina, ma anche questa può contenere i dati di chi la chiede
  const text = await get(file, 200)
  expect(text['content-type']).toContain('text/plain')
  expect(text['cache-control']).toBe('no-store')
  expect(text['x-content-type-options']).toBe('nosniff')
})

test('un errore non resta mai in cache, in qualunque forma sia scritto l’indirizzo', async ({
  request,
}) => {
  const html = await (await request.get(STATIC_PAGE)).text()
  const asset = /\/_nuxt\/[\w-]+\.js/.exec(html)![0]
  const missing = [
    ...['/_nuxt', '/_nuxt/', '/_nuxt//', '//_nuxt/', '/%5Fnuxt/', '/_NUXT/a.js'],
    ...['/_nuxt/builds', '/_nuxt/builds/', '/_nuxt/builds/meta/', '/_nuxt/fonts/'],
    ...['js', 'css', 'json', 'woff2', 'html'].map((type) => `/_nuxt/inesistente.${type}`),
    ...['/_nuxt/inesistente', '/_nuxt/inesistente.js/', '/_nuxt/inesistente.js?a=1'],
    ...['/_nuxt/%ff', '/_nuxt/a%2Fb.js', '/%5Fnuxt/a.js', '/_nuxt%2Fa.js', `${asset}/`],
    ...['/it/inesistente', '/_i18n/x/zz/messages.json', '/_media/inesistente'],
  ]
  // In un sito tutto statico alle navigazioni risponde Cloudflare, con il file della pagina 404 e le
  // intestazioni che `_headers` dà a quel percorso: non passano dal Worker, che non può cambiarle
  const modes = navigationsReachWorker() ? ['no-cors', 'navigate'] : ['no-cors']
  for (const path of missing) {
    for (const mode of modes) {
      // L'indirizzo intero: senza, Playwright leggerebbe "//_nuxt/" come un altro server
      const response = await request.get(`${localUrl(ports.main)}${path}`, {
        headers: { 'Sec-Fetch-Mode': mode },
      })
      expect(response.status(), path).toBe(404)
      expect(response.headers()['cache-control'], `${path} (${mode})`).toBe('no-store')
    }
  }
})

test('un errore non imposta il cookie della lingua e resta fuori dai motori di ricerca', async ({
  request,
}) => {
  const missing = [
    ...['/inesistente', '/it/inesistente', '/en/missing', '/api/inesistente'],
    ...['/_nuxt/inesistente.js', '/_media/inesistente', '/_i18n/x/zz/messages.json'],
    '/__sitemap__/inesistente.xml',
  ]
  const modes = navigationsReachWorker() ? ['no-cors', 'navigate'] : ['no-cors']
  for (const path of missing) {
    // La pagina di errore e la sua forma JSON sono due strade diverse di Nuxt
    for (const accept of ['text/html', 'application/json']) {
      for (const mode of modes) {
        const response = await request.get(path, {
          headers: { Accept: accept, 'Sec-Fetch-Mode': mode },
        })
        const label = `${path} (${accept}, ${mode})`
        expect(response.status(), label).toBe(404)
        expect(response.headers(), label).not.toHaveProperty('set-cookie')
        expect(response.headers()['x-robots-tag'], label).toBe('noindex')
      }
    }
  }
  // Dove la lingua si sceglie il cookie resta: il redirect di "/" e una pagina vera resa dal Worker.
  // `fetch` e non `request`, che ricorda i cookie: a chi ha già quello giusto non si riscrive
  const cookieOf = async (path: string, status: number) => {
    const response = await fetch(`${localUrl(ports.main)}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBe(status)
    return response.headers.get('set-cookie')
  }
  if (site.rootPage === 'worker') expect(await cookieOf('/', 302)).toContain(LOCALE_COOKIE_NAME)
  if (workerUnlessStatic('main', '/it/contatti') === 'worker') {
    expect(await cookieOf('/it/contatti', 200)).toContain(LOCALE_COOKIE_NAME)
  }
})

test('sitemap multilingua e robots', async ({ request }) => {
  const content = await readSitemaps(request)
  for (const path of ['/it', '/en', '/it/contatti', '/en/contact']) {
    expect(content).toMatch(new RegExp(`<loc>https://[^<]+${path}</loc>`))
  }
  expect(content).toContain('hreflang="x-default"')
})

// Le pagine rese dal Worker con successo sono un terzo percorso: la CSP la mette il rendering di
// Nuxt e il Worker la conserva, mentre negli errori e nelle API la riscrive. Le pagine di prova, fuori
// dalla sitemap, sono quelle senza SSR e quelle con uno script iniettato
for (const [name, declared, fixtures] of [
  ['main', site, []],
  ['variant', variantSite, Object.values(FIXTURE_PAGES).map((path) => `/it/${path}`)],
] as const) {
  test(`ogni pagina ha la CSP dichiarata, statica o resa dal Worker: ${name}`, async ({
    request,
  }) => {
    const server = localUrl(ports[name])
    const paths = [...(await sitemapPaths(request, server)), ...fixtures]
    expect(paths.length).toBeGreaterThan(fixtures.length)
    test.setTimeout(180_000 + paths.length * 1_000)
    for (const path of paths) {
      const response = await request.get(`${server}${path}`)
      expect(response.status(), path).toBe(200)
      expect(response.headers()['content-type'], path).toContain('text/html')
      const csp = response.headers()[CSP]
      expectDeclaredCsp(csp, declared)
      // Gli hash cambiano da una pagina all'altra e il confronto li salta. Quello dello script
      // iniettato non deve esserci mai: qui si controlla anche dove il browser non arriva al Worker
      expect(csp, path).not.toContain(hashOf(INJECTED_CODE))
      if (path.includes(FIXTURE_PAGES.injected)) {
        expect(await response.text(), path).toContain(INJECTED_CODE)
      }
    }
  })
}

test('la CSP si estende da sola con i domini dei servizi in site/site.ts', async ({ request }) => {
  for (const path of [STATIC_PAGE, WORKER_PAGE]) {
    const headers = (await request.get(`${localUrl(ports.variant)}${path}`)).headers()
    expect(parseCsp(headers[CSP])['script-src'], path).toContain(FIXTURE_SERVICE.origin)
    expectDeclaredCsp(headers[CSP], variantSite)
  }
})
