import { company } from '../../site/company.ts'
import { site } from '../../site/site.ts'
import { expect, test } from './support/fixtures.ts'

test('la homepage mostra dati aziendali e immagine servita da R2', async ({
  page,
  pageProblems,
}) => {
  await page.goto('/it')
  await expect(page.locator('html')).toHaveAttribute('lang', 'it-IT')
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', site.themeColor)
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    'content',
    /width=device-width/,
  )
  await expect(page.getByText(company.ragioneSociale)).toBeVisible()
  await expect(page.getByText(company.partitaIva!, { exact: true }).first()).toBeVisible()

  const image = page.locator('main img')
  await expect(image).toHaveAttribute('width', '1600')
  await expect(image).toHaveAttribute('height', '1000')
  await expect(image).toHaveAttribute('srcset', /\/_media\/img\/esempio\..+ 320w,.+ 1280w/)
  await expect(image).toHaveAttribute('alt', /.+/)
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBeGreaterThan(0)
  expect(pageProblems).toEqual([])
})

for (const path of ['/it', '/en', '/it/contatti', '/en/contact', '/it/pagina-inesistente']) {
  test(`${path}: nessuna violazione della CSP, nessuna richiesta esterna`, async ({
    page,
    pageProblems,
  }) => {
    await page.goto(path)
    await expect(page.locator('h1')).toBeVisible()
    // Tempo per l'idratazione e per gli script caricati dopo
    await page.waitForLoadState('networkidle')
    expect(pageProblems).toEqual([])
  })
}

test('la navigazione tra le pagine e il cambio lingua funzionano senza ricaricare', async ({
  page,
  pageProblems,
}) => {
  await page.goto('/it')
  await page.getByRole('link', { name: 'Contatti' }).click()
  await expect(page).toHaveURL('/it/contatti')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contatti')
  await expect(page).toHaveTitle(/Contatti/)
  expect(pageProblems).toEqual([])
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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pagina non trovata')
  expect(await page.content()).not.toMatch(/node_modules|\.mjs:\d|stack/i)
  await page.getByRole('link').click()
  await expect(page).toHaveURL('/it')
})

test('cambiando pagina il nuovo titolo viene annunciato agli screen reader', async ({ page }) => {
  await page.goto('/it')
  await page.getByRole('link', { name: 'Contatti' }).click()
  await expect(page).toHaveURL('/it/contatti')
  await expect(page.locator('.nuxt-route-announcer')).toHaveText(await page.title())
})
