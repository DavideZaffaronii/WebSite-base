/**
 * Le regole di instradamento con il Worker vero: chi risponde, con quale stato e quali intestazioni.
 * Quali richieste invocano il Worker lo provano con certezza i test con la spia
 * (test/output/routing.test.ts); qui `etag` distingue un file da una risposta creata al momento.
 */
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import { site } from '../../../site/site.ts'
import { expect, test } from '../support/fixtures.ts'

/** Come un browser che apre l'indirizzo */
const NAVIGATE = { 'Sec-Fetch-Mode': 'navigate' }

/** Dipendono dal singolo file, non dalle regole */
const OWN_HEADERS = ['etag', 'content-length', 'transfer-encoding', 'date', 'cf-cache-status']
const comparable = (headers: Record<string, string>) =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => !OWN_HEADERS.includes(name)))

for (const instance of ['main', 'production'] as const) {
  const base = localUrl(ports[instance])

  test.describe(`Worker ${instance}`, () => {
    test('pagina inesistente aperta dal browser: file 404, con le intestazioni di ogni pagina', async ({
      request,
    }) => {
      const page = (await request.get(`${base}/${site.defaultLocale}`)).headers()
      for (const path of ['/x', ...site.locales.map((locale) => `/${locale}/x/y`)]) {
        const response = await request.get(base + path, { headers: NAVIGATE })
        expect(response.status(), path).toBe(404)
        expect(response.headers(), path).toHaveProperty('etag')
        expect(comparable(response.headers()), path).toEqual(comparable(page))
        expect(await response.text(), path).toMatch(/<meta name="robots" content="noindex/)
      }
    })

    test('pagina inesistente chiesta da un bot: 404 creato dal Worker', async ({ request }) => {
      // Con le maiuscole non è la stessa pagina: il Worker non ne crea una seconda copia
      // `/wp-login.php` su Cloudflare lo ferma la regola WAF contro i bot (docs/ANTI-ABUSO.md), che
      // in locale non esiste: qui si vede cosa succede finché manca
      for (const path of ['/it/x', '/wp-login.php', '/IT', '/IT/contatti', '/it/CONTATTI/']) {
        const response = await request.get(base + path)
        expect(response.status(), path).toBe(404)
        expect(response.headers(), path).not.toHaveProperty('etag')
        expect(response.headers()['cache-control'], path).toBe('no-store')
      }
    })

    // Per un browser `//example.org/` è un altro sito: non deve mai arrivare in `location`
    test('indirizzo con due barre: nessun redirect verso un altro sito', async ({ request }) => {
      for (const path of ['//example.org/', '//example.org/it', '//example.org']) {
        const asked = await request.get(base + path, { maxRedirects: 0 })
        expect(asked.status(), path).toBe(404)
        expect(asked.headers(), path).not.toHaveProperty('location')
        const opened = await request.get(base + path, { headers: NAVIGATE, maxRedirects: 0 })
        expect(opened.status(), path).toBe(307)
        expect(opened.headers().location, path).toBe(path.slice(1))
      }
    })

    test('endpoint aperto dal browser: 404 statico in lettura, 405 per un form classico', async ({
      request,
    }) => {
      const read = await request.get(`${base}/api/contact`, { headers: NAVIGATE })
      expect(read.status()).toBe(404)
      expect(read.headers()).toHaveProperty('etag')
      const form = await request.post(`${base}/api/contact`, {
        headers: NAVIGATE,
        form: { name: 'Anna' },
      })
      expect(form.status()).toBe(405)
    })

    test('file con hash mancante: il 404 non resta in cache', async ({ request }) => {
      // `no-cors` e `cors`: come il browser chiede script, stili e moduli
      for (const mode of [undefined, 'no-cors', 'cors']) {
        const response = await request.get(`${base}/_nuxt/inesistente.js`, {
          headers: mode ? { 'Sec-Fetch-Mode': mode } : {},
        })
        expect(response.status(), mode).toBe(404)
        expect(response.headers()['cache-control'], mode).toBe('no-store')
      }
    })

    test('favicon: un file, con le intestazioni di sicurezza', async ({ request }) => {
      const response = await request.get(`${base}/favicon.ico`)
      expect(response.status()).toBe(200)
      const { 'content-type': type, ...headers } = response.headers()
      expect(type).toMatch(/^image\//)
      expect(headers).toHaveProperty('etag')
      const page = (await request.get(`${base}/${site.defaultLocale}`)).headers()
      expect({ ...comparable(headers), 'content-type': '' }).toEqual({
        ...comparable(page),
        'content-type': '',
      })
    })

    test('/sitemap.xml porta alla sitemap', async ({ request }) => {
      const response = await request.get(`${base}/sitemap.xml`)
      expect(new URL(response.url()).pathname).toBe('/sitemap_index.xml')
      expect(response.status()).toBe(200)
    })
  })
}
