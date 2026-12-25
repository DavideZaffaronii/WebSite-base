/**
 * Ciò che vede nel browser chi supera il limite di un gruppo di pagine (`request.pages` in
 * site/limits.ts). Il gruppo di prova sta solo nel build alternativo (test/fixtures/site-variant).
 */
import { limits } from '../../site/limits.ts'
import { localUrl, ports } from '../../scripts/lib/e2e-ports.ts'
import { navigationsReachWorker } from '../../scripts/lib/read-wrangler.ts'
import { renderLimitedPage } from '../../server/utils/abuse/limited-page.ts'
import { FIXTURE_LIMITED } from '../fixtures/site-variant/names.ts'
import { site as variantSite } from '../fixtures/site-variant/site.ts'
import { expect, test } from './support/fixtures.ts'

test.use({ baseURL: localUrl(ports.variant) })

/** Fuori da ogni file: in ogni progetto è una richiesta per il Worker, se chi naviga ci arriva */
const NOT_A_FILE = `${FIXTURE_LIMITED.root}/pagina-che-non-esiste`

test('oltre il limite di un gruppo di pagine il browser mostra una pagina, senza violare la CSP', async ({
  page,
  request,
  pageProblems,
}) => {
  const { limit } = limits.burst
  // Stesso IP del browser: `request` e la pagina mandano le stesse intestazioni
  const exhaust = () =>
    Promise.all(Array.from({ length: limit }, () => request.get(FIXTURE_LIMITED.worker)))
  /** Apre la pagina dopo aver consumato il limite. `expected`: lo stato che dice che è andata così */
  const open = async (path: string, expected: number) => {
    let response = null
    // Wrangler conta per minuto di orologio: se il minuto cambia tra le due cose si riprova
    for (let attempt = 0; attempt < 3 && response?.status() !== expected; attempt++) {
      await exhaust()
      response = await page.goto(path)
    }
    expect(response?.status(), path).toBe(expected)
    return response!
  }

  if (!navigationsReachWorker()) {
    // Sito tutto statico: a chi naviga risponde Cloudflare con la pagina 404, e il Worker non lo vede.
    // Lì un gruppo di pagine non ferma il browser, ma non c'è nemmeno una pagina da rendere
    await open(`/${variantSite.defaultLocale}${NOT_A_FILE}`, 404)
    await expect(page.locator('h1')).toBeVisible()
    return
  }
  for (const locale of variantSite.locales) {
    const response = await open(`/${locale}${NOT_A_FILE}`, 429)
    expect(response.headers()['cache-control'], locale).toBe('no-store')
    expect(Number(response.headers()['retry-after']), locale).toBeGreaterThan(0)
    expect(await response.text(), locale).toBe(renderLimitedPage('rate_limited', locale))
    await expect(page.locator('html')).toHaveAttribute('lang', locale)
    await expect(page.locator('h1')).toHaveText(await page.title())
    await expect(page.locator('main p')).toBeVisible()
  }
  // Una pagina vera del gruppo, resa dal Worker: stessa risposta
  await open(`/${variantSite.defaultLocale}/${FIXTURE_LIMITED.page}`, 429)
  await expect(page.locator('h1')).toHaveText(await page.title())
  expect(pageProblems).toEqual([])
})
