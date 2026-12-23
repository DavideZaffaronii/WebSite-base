/**
 * Nessun indirizzo deve far rispondere il Worker con un errore del server o con un messaggio interno:
 * chiunque potrebbe riempire i log di errori veri. L'elenco delle route si legge dall'output
 * compilato, quindi comprende quelle che i moduli registrano da soli, anche in futuro.
 */
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import { site } from '../../../site/site.ts'
import { expect, test } from '../support/fixtures.ts'
import { WORKERS, fillParams, inGroups, readRoutes, unusualForms } from '../support/routes.ts'

/** Un indirizzo per ogni route, con un valore al posto dei parametri. Le API: malformed.spec.ts */
const routePaths = (output: string) => [
  ...new Set(
    readRoutes(output)
      .filter(({ path }) => !path.startsWith('/api/'))
      .map(({ path }) => fillParams(path)),
  ),
]

/** Nomi che un modulo può togliere dall'elenco ma che chi attacca prova comunque */
const KNOWN_PATHS = [
  ...['/sitemap_index.xml', '/sitemap.xml', '/__sitemap__/it-IT.xml', '/__sitemap__/style.xsl'],
  ...['/robots.txt', '/_i18n/x/it/messages.json', '/_i18n/x/zz/messages.json'],
  ...['/_ipx/w_1/a.png', '/_media/a.avif', '/_fonts/a.woff2', '/__nuxt_error', '/_nuxt/a.js'],
]

/**
 * Testi scritti per chi sviluppa: messaggi dei moduli, percorsi dei file, punti del codice.
 * `prerenderedAt` è invece un dato di ogni pagina statica di Nuxt, e in un sito con una pagina 404
 * statica è nel corpo di alcune risposte 404.
 */
const INTERNALS = /prerendered(?!At")|zeroRuntime|node_modules|\.mjs|"stack"/

for (const [name, output] of WORKERS) {
  test(`nessun indirizzo provoca un errore del server: ${name}`, async ({ request }) => {
    const found = routePaths(output)
    // Se cambia il modo in cui Nitro scrive l'elenco, il test non deve passare a vuoto
    expect(found).toEqual(
      expect.arrayContaining(['/robots.txt', '/_i18n/inesistente/inesistente/messages.json']),
    )
    const failures: string[] = []
    const check = async (method: string, path: string) => {
      const response = await request.fetch(`${localUrl(ports[name])}${path}`, {
        method,
        maxRedirects: 0,
      })
      const status = response.status()
      // 405 dei file statici: li rifiuta Cloudflare, prima del Worker
      const isCached =
        status >= 400 && status !== 405 && response.headers()['cache-control'] !== 'no-store'
      const isRevealing = status >= 400 && INTERNALS.test(await response.text())
      if (status >= 500 || isCached || isRevealing) failures.push(`${method} ${path}: ${status}`)
    }
    const paths = [...found, ...KNOWN_PATHS]
    const requests = [
      ...[...new Set(paths.flatMap(unusualForms))].map((path) => ['GET', path] as const),
      // Gli altri metodi seguono la stessa strada: basta provarli sulle forme più comuni
      ...['HEAD', 'POST', 'DELETE', 'OPTIONS'].flatMap((method) =>
        paths.flatMap((path) => [[method, path] as const, [method, `${path}/`] as const]),
      ),
    ]
    // Le richieste crescono con le route del progetto, e il tempo massimo con loro
    test.setTimeout(180_000 + requests.length * 1_000)
    await inGroups(requests, ([method, path]) => check(method, path))
    expect(failures).toEqual([])
  })

  test(`ogni pagina ha un solo indirizzo: ${name}`, async ({ request }) => {
    const get = (path: string) =>
      request.get(`${localUrl(ports[name])}${path}`, { maxRedirects: 0 })
    for (const path of ['/it', '/en', '/it/contatti', '/en/contact']) {
      expect((await get(path)).status(), path).toBe(200)
      // Con le maiuscole è un altro indirizzo, anche se la pagina è statica e la richiesta arriva al Worker
      const upper = path.toUpperCase()
      const forms = [upper, `${upper}/`, `${path.slice(0, -1)}${upper.at(-1)}`]
      for (const form of [...forms, `/${upper[1]}${path.slice(2)}`]) {
        expect((await get(form)).status(), form).toBe(404)
      }
      // La barra finale resta ammessa: una pagina statica rimanda all'indirizzo senza, una del Worker
      // lo dichiara come canonico
      const withSlash = await get(`${path}/`)
      if (withSlash.status() === 200) {
        const canonical = /<link[^>]*rel="canonical"[^>]*>/.exec(await withSlash.text())?.[0]
        expect(canonical, path).toContain(`href="https://${site.domain}${path}"`)
      } else {
        expect(withSlash.status(), path).toBe(307)
        expect(withSlash.headers().location, path).toBe(path)
      }
    }
  })

  test(`il nome del sito non lo decide chi chiama: ${name}`, async ({ request }) => {
    for (const host of ['altro.example', 'a b', '[', '%', 'altro.example, b']) {
      for (const path of ['/', '/it/inesistente', '/it/contatti', '/sitemap_index.xml/']) {
        const response = await request.get(`${localUrl(ports[name])}${path}`, {
          headers: { 'X-Forwarded-Host': host },
          maxRedirects: 0,
        })
        expect(response.status(), `${path} con "${host}"`).toBeLessThan(500)
        const text = JSON.stringify(response.headers()) + (await response.text())
        expect(text, path).not.toContain('altro.example')
      }
    }
  })
}
