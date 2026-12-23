/**
 * Script inline: partono tutti quelli scritti da Nuxt e dai suoi moduli, in ogni tipo di pagina, e
 * nessun altro. Le pagine di prova stanno solo nel build alternativo (test/fixtures/site-variant).
 */
import { createHash } from 'node:crypto'
import { localUrl, ports } from '../../scripts/lib/e2e-ports.ts'
import { navigationsReachWorker } from '../../scripts/lib/read-wrangler.ts'
import { FIXTURE_PAGES, INJECTED_CODE } from '../fixtures/site-variant/names.ts'
import { CSP } from './support/csp.ts'
import { expect, test } from './support/fixtures.ts'
import { waitForHydration } from './support/page.ts'

test.use({ baseURL: localUrl(ports.variant) })

/** In un sito tutto statico il browser non può aprire una pagina resa dal Worker: c'è solo la statica */
const skipWorkerPage = (isStatic: boolean) =>
  test.skip(
    !isStatic && !navigationsReachWorker(),
    'il progetto non fa arrivare le navigazioni al Worker (not_found_handling in wrangler.jsonc)',
  )

const hashOf = (code: string) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`

for (const [label, path, isStatic] of [
  ['resa dal Worker', FIXTURE_PAGES.spa, false],
  ['statica', FIXTURE_PAGES.spaStatic, true],
] as const) {
  test(`pagina senza SSR, ${label}: nessuna violazione della CSP`, async ({
    page,
    pageProblems,
  }) => {
    skipWorkerPage(isStatic)
    const response = await page.goto(`/it/${path}`)
    expect(response?.status()).toBe(200)
    expect('etag' in response!.headers()).toBe(isStatic)
    await expect(page.locator('h1')).toHaveText('Pagina di prova senza SSR')
    await waitForHydration(page)
    await page.waitForLoadState('networkidle')
    expect(pageProblems).toEqual([])
    // Lo script che nuxt-site-config aggiunge dopo il contenuto è partito davvero
    expect(await page.evaluate(() => '__NUXT_SITE_CONFIG__' in window)).toBe(true)
  })
}

for (const [label, path, isStatic] of [
  ['resa dal Worker', FIXTURE_PAGES.injected, false],
  ['statica', FIXTURE_PAGES.injectedStatic, true],
] as const) {
  test(`script iniettato in una pagina ${label}: resta bloccato ovunque si trovi`, async ({
    page,
  }) => {
    skipWorkerPage(isStatic)
    const violations: string[] = []
    page.on('console', (message) => {
      if (message.text().startsWith('CSP: script-src-elem inline')) violations.push(message.text())
    })
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (event) => {
        console.error(`CSP: ${event.violatedDirective} ${event.blockedURI}`)
      })
    })
    const response = await page.goto(`/it/${path}`)
    const html = await response!.text()
    // Nel contenuto, nei due punti dei <Teleport>, nella descrizione della pagina e, nella sua
    // intestazione, in uno stile e in un <noscript>: lì è testo, ma il suo hash autorizzerebbe gli altri
    expect(html.split(INJECTED_CODE)).toHaveLength(7)
    expect(response!.headers()[CSP]).not.toContain(hashOf(INJECTED_CODE))
    await waitForHydration(page)
    expect(await page.evaluate(() => 'e2eInjected' in window)).toBe(false)
    expect(violations).toHaveLength(3)
  })
}
