/**
 * Prova che la copia sia davvero un sito tutto statico: senza, gli altri test passerebbero perché la
 * copia è uguale alla base. scripts/lib/static-site.ts la mette tra i test della copia, dove i percorsi
 * qui sotto valgono lo stesso.
 */
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import { navigationsReachWorker } from '../../../scripts/lib/read-wrangler.ts'
import { FIXTURE_CACHE, FIXTURE_PAGES } from '../../fixtures/site-variant/names.ts'
import { readAnswerer } from '../../helpers/answerer.ts'
import { expect, test } from '../../e2e/support/fixtures.ts'
import { WORKERS } from '../../e2e/support/routes.ts'

test('le pagine sono file e i redirect sono righe di _redirects', () => {
  for (const [name, output] of WORKERS) {
    for (const path of ['/', '/it', '/en', '/it/contatti', '/en/contact']) {
      expect(readAnswerer(output, path), `${name} ${path}`).toBe('file')
    }
  }
  for (const page of Object.values(FIXTURE_PAGES)) {
    expect(readAnswerer('.output-variant', `/it/${page}`), page).toBe('file')
  }
  for (const path of [FIXTURE_CACHE.moved, FIXTURE_CACHE.movedCached]) {
    expect(readAnswerer('.output-variant', path), path).toBe('redirects')
  }
})

test('chi apre una pagina inesistente riceve un file, senza il Worker', async ({ request }) => {
  expect(navigationsReachWorker()).toBe(false)
  for (const [name] of WORKERS) {
    const url = `${localUrl(ports[name])}/it/inesistente`
    const opened = await request.get(url, { headers: { 'Sec-Fetch-Mode': 'navigate' } })
    expect(opened.status(), name).toBe(404)
    expect(opened.headers(), name).toHaveProperty('etag')
    const fetched = await request.get(url)
    expect(fetched.status(), name).toBe(404)
    expect(fetched.headers(), name).not.toHaveProperty('etag')
  }
})
