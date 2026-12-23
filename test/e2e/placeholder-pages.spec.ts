/**
 * Contenuto delle pagine segnaposto della base. È un file del progetto: quando costruisci la homepage e il
 * menu veri, adatta questi test alle tue pagine. Ciò che vale per ogni sito è in pages.spec.ts.
 */
import { company } from '../../site/company.ts'
import { site } from '../../site/site.ts'
import { expect, test } from './support/fixtures.ts'
import { waitForHydration } from './support/page.ts'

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

test('la navigazione tra le pagine e il cambio lingua funzionano senza ricaricare', async ({
  page,
  pageProblems,
}) => {
  await page.goto('/it')
  // Prima che Vue sia attivo il link ricaricherebbe la pagina
  await waitForHydration(page)
  const loads: string[] = []
  page.on('request', (request) => {
    if (request.isNavigationRequest()) loads.push(request.url())
  })
  await page.getByRole('link', { name: 'Contatti', exact: true }).click()
  await expect(page).toHaveURL('/it/contatti')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contatti')
  await expect(page).toHaveTitle(/Contatti/)
  expect(loads).toEqual([])
  expect(pageProblems).toEqual([])
})

test('cambiando pagina il nuovo titolo viene annunciato agli screen reader', async ({ page }) => {
  await page.goto('/it')
  await waitForHydration(page)
  await page.getByRole('link', { name: 'Contatti', exact: true }).click()
  await expect(page).toHaveURL('/it/contatti')
  // Il titolo cambia dopo l'indirizzo: letto subito sarebbe ancora quello della homepage
  await expect(page).toHaveTitle(/Contatti/)
  await expect(page.locator('.nuxt-route-announcer')).toHaveText(await page.title())
})
