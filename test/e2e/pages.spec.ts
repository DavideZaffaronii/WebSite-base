import { siteText } from '../helpers/texts.ts'
import { expect, test } from './support/fixtures.ts'
import { waitForHydration } from './support/page.ts'
import { sitemapPaths } from './support/sitemap.ts'

for (const path of ['/it', '/en', '/it/contatti', '/en/contact', '/it/pagina-inesistente']) {
  test(`${path}: nessuna violazione della CSP, nessuna richiesta esterna`, async ({
    page,
    pageProblems,
  }) => {
    await page.goto(path)
    await expect(page.locator('h1')).toBeVisible()
    // Idratazione, poi gli script caricati dopo
    await waitForHydration(page)
    await page.waitForLoadState('networkidle')
    expect(pageProblems).toEqual([])
  })
}

test('ogni pagina della sitemap: nessuna violazione della CSP, nessuna richiesta esterna', async ({
  page,
  request,
  pageProblems,
}) => {
  // Le pagine aggiunte da un progetto entrano da sole in questo controllo
  const paths = await sitemapPaths(request)
  expect(paths.length).toBeGreaterThan(0)
  test.setTimeout(180_000 + paths.length * 10_000)
  for (const path of paths) {
    const response = await page.goto(path)
    expect(response?.status(), path).toBe(200)
    await waitForHydration(page)
    await page.waitForLoadState('networkidle')
    expect(pageProblems, path).toEqual([])
  }
})

test.describe('"/" porta alla lingua di chi visita', () => {
  test('italiano', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL('/it')
  })

  test.describe('browser in inglese', () => {
    test.use({ locale: 'en-GB' })
    test('inglese, e la scelta resta nel cookie', async ({ page, context }) => {
      await page.goto('/')
      await expect(page).toHaveURL('/en')
      const cookies = await context.cookies()
      expect(cookies.find(({ name }) => name === 'i18n_locale')).toMatchObject({
        value: 'en',
        sameSite: 'Lax',
      })
    })
  })
})

test('una pagina inesistente risponde 404 senza dettagli tecnici', async ({ page }) => {
  const response = await page.goto('/it/pagina-inesistente')
  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(siteText('error.notFoundTitle'))
  expect(await page.content()).not.toMatch(/node_modules|\.mjs:\d|stack/i)
  // Dal contenuto della pagina e non dal menu: chi ci finisce deve trovare lì la strada per tornare
  await page.locator('main a[href="/it"]').first().click()
  await expect(page).toHaveURL('/it')
})
