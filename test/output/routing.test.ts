/**
 * Chi risponde a ogni richiesta: Cloudflare con un file (gratis) o il Worker (contata nella quota).
 * Il Worker è sostituito da una spia (test/helpers/spy-worker.ts). Tutto in locale, con Wrangler:
 * come ripetere le prove su Cloudflare dopo il primo deploy è in docs/DEPLOY.md.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mergeRedirects } from '../../modules/static-pages/checks.ts'
import { listEnvironments } from '../../scripts/lib/read-wrangler.ts'
import { security } from '../../site/security.ts'
import { site } from '../../site/site.ts'
import {
  ORIGIN,
  linksOf,
  outputFiles,
  servedPath,
  sitePages,
  sitemapEntries,
} from '../helpers/output-pages.ts'
import { startSpy, type Spy, type SpyResponse } from '../helpers/spy-worker.ts'

/**
 * Ferma solo un test bloccato. Qui il tempo dipende dalla CPU che gli altri processi lasciano: su un
 * computer carico Wrangler impiega molti secondi ad avviarsi, e un test che chiede ogni file pubblicato
 * supera i 5 secondi che Vitest concede se non si indica nulla
 */
const TIMEOUT = 180_000
vi.setConfig({ testTimeout: TIMEOUT })

const summary = ({ status, reachedWorker }: SpyResponse) => ({ status, reachedWorker })
const fromFile = (status: number) => ({ status, reachedWorker: false })
/** La spia risponde sempre 200 */
const fromWorker = { status: 200, reachedWorker: true }

function useSpy(options: Parameters<typeof startSpy>[0]) {
  let spy: Spy
  beforeAll(async () => void (spy = await startSpy(options)), TIMEOUT)
  afterAll(() => spy?.stop(), TIMEOUT)
  return { get: (...args: Parameters<Spy['get']>) => spy.get(...args) }
}

describe.each(['', ...listEnvironments()])('ambiente "%s"', (env) => {
  const { get } = useSpy({ env })

  it('la spia vede davvero le richieste che arrivano al Worker', async () => {
    expect(summary(await get('/api/challenge', { method: 'POST' }))).toEqual(fromWorker)
  })

  it('ogni file pubblicato è servito senza invocare il Worker', async () => {
    const files = outputFiles()
    expect(files).toEqual(expect.arrayContaining(['favicon.ico', 'robots.txt', 'index.html']))
    for (const file of files) {
      for (const navigate of [false, true]) {
        const response = await get(encodeURI(servedPath(file)), { navigate })
        expect(summary(response), file).toEqual(fromFile(200))
      }
    }
  })

  it('sitemap, canonical e hreflang indicano indirizzi serviti subito, senza redirect', async () => {
    const urls = [
      ...sitemapEntries().flatMap(({ url, alternates }) => [url, ...alternates.map((a) => a.href)]),
      ...sitePages().flatMap(({ html }) =>
        [...linksOf(html, 'canonical'), ...linksOf(html, 'alternate')].map(({ href }) => href),
      ),
    ]
    expect(urls.length).toBeGreaterThan(0)
    for (const url of new Set(urls)) {
      expect(url).toMatch(new RegExp(`^${ORIGIN}/`))
      const response = await get(url!.slice(ORIGIN.length), { navigate: true })
      expect(summary(response), url).toEqual(fromFile(200))
    }
  })

  it('gli altri modi di scrivere un indirizzo portano a quello vero', async () => {
    for (const { path } of sitePages()) {
      for (const variant of [`${path}/`, `${path}.html`]) {
        for (const navigate of [true, false]) {
          const response = await get(variant, { navigate })
          expect(summary(response), variant).toEqual(fromFile(307))
          expect(response.headers.location).toBe(path)
        }
      }
    }
  })

  it('/sitemap.xml porta alla sitemap senza invocare il Worker', async () => {
    const response = await get('/sitemap.xml')
    expect(summary(response)).toEqual(fromFile(307))
    expect(response.headers.location).toBe('/sitemap_index.xml')
    expect(summary(await get('/sitemap_index.xml'))).toEqual(fromFile(200))
  })

  it('pagina inesistente aperta dal browser: 404 statico nella lingua dell’indirizzo', async () => {
    for (const locale of site.locales) {
      const response = await get(`/${locale}/pagina/inesistente`, { navigate: true })
      expect(summary(response)).toEqual(fromFile(404))
      expect(response.body).toMatch(new RegExp(`<html[^>]*\\slang="${locale}-`))
    }
    expect(summary(await get('/inesistente', { navigate: true }))).toEqual(fromFile(404))
  })

  it('pagina inesistente chiesta da un bot o da uno script: risponde il Worker', async () => {
    // Su Cloudflare `/wp-login.php` lo ferma prima la regola WAF contro i bot, se il titolare l'ha
    // creata (docs/ANTI-ABUSO.md). Qui le regole WAF non esistono: si vede cosa succede senza
    for (const path of ['/it/pagina-inesistente', '/wp-login.php', '/_nuxt/inesistente.js']) {
      expect(summary(await get(path)), path).toEqual(fromWorker)
      expect((await get(path, { method: 'HEAD' })).reachedWorker, path).toBe(true)
    }
  })

  it('con le maiuscole è un altro indirizzo: 404 statico dal browser, Worker per i bot', async () => {
    for (const { path } of sitePages()) {
      const upper = path.toUpperCase()
      const opened = await get(upper, { navigate: true })
      expect(summary(opened), upper).toEqual(fromFile(404))
      // `/IT` non è una lingua: è il 404 generale, non quello di `/it/404.html`
      expect(opened.body).toBe((await get('/inesistente', { navigate: true })).body)
      expect(summary(await get(upper)), upper).toEqual(fromWorker)
    }
  })

  // Per un browser `//example.org/` e `/\example.org/` sono un altro sito: non devono finire in `location`
  it('un indirizzo con due barre o una barra rovesciata resta nel sito', async () => {
    for (const path of ['//example.org/', '/\\example.org/', '//example.org/it']) {
      const opened = await get(path, { navigate: true })
      expect(summary(opened), path).toEqual(fromFile(307))
      expect(opened.headers.location, path).toBe(`/example.org/${path.endsWith('it') ? 'it' : ''}`)
      // Chiesto da uno script decide il Worker, che risponde 404: test/e2e/api/static-routing.spec.ts
      expect(summary(await get(path)), path).toEqual(fromWorker)
    }
  })

  it('le immagini che in locale serve il Worker (/_media/) gli arrivano', async () => {
    expect(summary(await get('/_media/img/x.avif'))).toEqual(fromWorker)
  })

  it('file con hash mancante scritto nella barra degli indirizzi: 404 statico, e resta in cache', async () => {
    const response = await get('/_nuxt/inesistente.js', { navigate: true })
    expect(summary(response)).toEqual(fromFile(404))
    expect(response.headers['cache-control']).toMatch(/immutable/)
  })

  it('endpoint: chiamato dalle pagine arriva al Worker, aperto dal browser no', async () => {
    expect(summary(await get('/api/contact', { method: 'POST' }))).toEqual(fromWorker)
    expect(summary(await get('/api/contact'))).toEqual(fromWorker)
    expect(summary(await get('/api/contact', { navigate: true }))).toEqual(fromFile(404))
    const form = await get('/api/contact', { method: 'POST', navigate: true })
    expect(summary(form)).toEqual(fromFile(405))
  })

  it('ogni risposta senza Worker ha le intestazioni di sicurezza e la stessa CSP', async () => {
    const pages = [
      ...outputFiles().map((file) => encodeURI(servedPath(file))),
      // Redirect
      '/sitemap.xml',
      ...sitePages().flatMap(({ path }) => [`${path}/`, `${path}.html`]),
      // 404
      '/inesistente',
      ...site.locales.map((locale) => `/${locale}/inesistente`),
    ]
    const policy = (await get(`/${site.defaultLocale}`)).headers['content-security-policy']
    expect(policy).toContain("default-src 'self'")
    for (const path of pages) {
      const { headers } = await get(path, { navigate: true })
      expect(headers['content-security-policy'], path).toBe(policy)
      for (const [name, value] of Object.entries(security.headers)) {
        expect(headers[name.toLowerCase()], `${path} ${name}`).toBe(value)
      }
    }
  })
})

// Il template non ne dichiara: qui Wrangler esegue le righe che il build scriverebbe in `_redirects`
describe('redirect di un progetto (routeRules e public/_redirects)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'redirects-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))
  const rules = {
    '/chi-siamo.html': { redirect: { to: '/it', statusCode: 301 } },
    '/storia': { redirect: { to: '/it', statusCode: 301 } },
    '/stato-303': { redirect: { to: '/it', statusCode: 303 } },
    '/stato-307': { redirect: { to: '/it', statusCode: 307 } },
    '/stato-308': { redirect: { to: '/it', statusCode: 308 } },
    '/vecchio/**': { redirect: { to: '/it/nuovo/**', statusCode: 301 } },
    // Scritta dopo, ma più precisa: deve valere lei
    '/vecchio/2020/**': { redirect: { to: '/it/archivio/**', statusCode: 301 } },
  }
  const own = '/prodotti.html /it 302\n/senza-stato /it\n/stessa-pagina /it 200\n'
  writeFileSync(join(directory, '_redirects'), mergeRedirects(own, rules))
  for (const file of ['it.html', '404.html']) {
    writeFileSync(join(directory, file), `<!doctype html><title>${file}</title>`)
  }
  const { get } = useSpy({ assets: { directory } })

  it.each([
    ['/chi-siamo.html', 301, '/it'],
    ['/prodotti.html', 302, '/it'],
    // In public/_redirects lo stato si può omettere
    ['/senza-stato', 302, '/it'],
    ['/stato-303', 303, '/it'],
    ['/stato-307', 307, '/it'],
    ['/stato-308', 308, '/it'],
    // Con o senza barra finale, come in `yarn dev`
    ['/storia', 301, '/it'],
    ['/storia/', 301, '/it'],
    ['/vecchio', 301, '/it/nuovo'],
    ['/vecchio/', 301, '/it/nuovo'],
    ['/vecchio/estate', 301, '/it/nuovo/estate'],
    ['/vecchio/2024/estate?da=email', 301, '/it/nuovo/2024/estate?da=email'],
    // Dentro una sezione la barra finale resta: la toglie Cloudflare al passaggio successivo
    ['/vecchio/estate/', 301, '/it/nuovo/estate/'],
    ['/vecchio/2020/estate', 301, '/it/archivio/estate'],
    ['/vecchio/2020', 301, '/it/archivio'],
    // Un indirizzo scritto per uscire dal sito resta nel sito
    ['/vecchio//altro.example', 301, '/it/nuovo/altro.example'],
  ])('%s: %i verso %s, per browser e bot, senza Worker', async (path, status, location) => {
    for (const navigate of [true, false]) {
      const response = await get(path, { navigate })
      expect(summary(response), path).toEqual(fromFile(status))
      expect(response.headers.location).toBe(location)
    }
  })

  it('con lo stato 200 mostra la pagina di destinazione, senza cambiare indirizzo', async () => {
    for (const navigate of [true, false]) {
      const response = await get('/stessa-pagina', { navigate })
      expect(summary(response)).toEqual(fromFile(200))
      expect(response.headers.location).toBeUndefined()
      expect(response.body).toContain('<title>it.html</title>')
    }
  })

  it('la destinazione non è controllata: se lì non c’è una pagina si arriva al 404', async () => {
    const { headers } = await get('/vecchio/estate', { navigate: true })
    expect(headers.location).toBe('/it/nuovo/estate')
    expect(summary(await get(headers.location!, { navigate: true }))).toEqual(fromFile(404))
  })

  it('vale solo per gli indirizzi dichiarati', async () => {
    expect(summary(await get('/vecchio-negozio', { navigate: true }))).toEqual(fromFile(404))
    // Una riga di public/_redirects vale per l'indirizzo scritto, non per quello con la barra finale
    expect(summary(await get('/prodotti.html/', { navigate: true }))).toEqual(fromFile(404))
    expect(summary(await get('/chi-siamo.html/', { navigate: true }))).toEqual(fromFile(404))
    expect(summary(await get('/it', { navigate: true }))).toEqual(fromFile(200))
  })
})

// Le alternative descritte in docs/PAGINE-STATICHE.md: chi le sceglie deve sapere cosa cambia
describe('con run_worker_first su /api/*, /_media/* e una pagina dinamica', () => {
  const { get } = useSpy({
    assets: { run_worker_first: ['/api/*', '/_media/*', '/it/disponibilita'] },
  })

  it('al Worker arriva solo ciò che è elencato', async () => {
    for (const navigate of [false, true]) {
      expect(summary(await get('/api/contact', { navigate }))).toEqual(fromWorker)
      expect(summary(await get('/_media/img/x.avif', { navigate }))).toEqual(fromWorker)
      expect(summary(await get('/it/pagina-inesistente', { navigate }))).toEqual(fromFile(404))
      expect(summary(await get('/it', { navigate }))).toEqual(fromFile(200))
    }
  })

  it('una pagina dinamica si apre solo nelle lingue elencate', async () => {
    expect(summary(await get('/it/disponibilita', { navigate: true }))).toEqual(fromWorker)
    expect(summary(await get('/en/availability', { navigate: true }))).toEqual(fromFile(404))
  })

  it('il 404 di un file con hash mancante può restare un anno nella cache del browser', async () => {
    const response = await get('/_nuxt/inesistente.js')
    expect(summary(response)).toEqual(fromFile(404))
    expect(response.headers['cache-control']).toMatch(/max-age=31536000, immutable/)
  })
})

describe('con run_worker_first solo su /api/*', () => {
  const { get } = useSpy({ assets: { run_worker_first: ['/api/*'] } })

  it('le immagini servite dal Worker in locale non si caricano più', async () => {
    expect(summary(await get('/_media/img/x.avif'))).toEqual(fromFile(404))
  })
})

describe('con not_found_handling "none"', () => {
  const { get } = useSpy({ assets: { not_found_handling: 'none' } })

  it('le pagine restano statiche, tutto il resto arriva al Worker', async () => {
    for (const { path } of sitePages()) {
      expect(summary(await get(path, { navigate: true })), path).toEqual(fromFile(200))
    }
    for (const path of ['/it/pagina-dinamica', '/api/conferma', '/_nuxt/inesistente.js']) {
      for (const navigate of [false, true]) {
        expect(summary(await get(path, { navigate })), path).toEqual(fromWorker)
      }
    }
    const form = await get('/api/contact', { method: 'POST', navigate: true })
    expect(summary(form)).toEqual(fromWorker)
  })
})
