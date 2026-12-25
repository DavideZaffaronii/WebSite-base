/** Ciò che cambia quando le pagine sono tutte file: 404 statici, "/" statica, contatti senza JS. */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { company } from '../../site/company.ts'
import { site } from '../../site/site.ts'
import { expect, randomEmail, test } from './support/fixtures.ts'
import { mailpitMessagesFrom } from './support/mail.ts'
import { waitForHydration } from './support/page.ts'

/** Il testo può essere cambiato dal progetto: `project.json` vince su `base.json`. */
const notFoundTitle = (locale: string) =>
  ['project', 'base']
    .map((file) => JSON.parse(readFileSync(`i18n/locales/${locale}/${file}.json`, 'utf8')))
    .find((messages) => messages.error?.notFoundTitle).error.notFoundTitle as string
const TITLES = Object.fromEntries(
  site.locales.map((locale) => [locale, notFoundTitle(locale)]),
) as Record<(typeof site.locales)[number], string>

/** Contenuto visibile, senza i segnaposto con cui Vue ritrova gli elementi. */
const contentOf = (html: string) =>
  /<main\b[^>]*>[\s\S]*<\/main>/.exec(html)![0].replace(/<!--[\s\S]*?-->/g, '')

/**
 * Apre un indirizzo che manca e controlla che il file ricevuto resti com'è: nessuna ricarica, nessun
 * cambio di lingua o di indirizzo quando si attiva JavaScript.
 */
async function openNotFound(page: Page, path: string) {
  const documents: string[] = []
  page.on('request', (request) => {
    if (request.isNavigationRequest()) documents.push(request.url())
  })
  const response = await page.goto(path)
  // Servito come file, non creato dal Worker
  expect(response!.headers()).toHaveProperty('etag')
  const served = await response!.text()
  await waitForHydration(page)
  await page.waitForLoadState('networkidle')
  expect(contentOf(await page.content())).toBe(contentOf(served))
  await expect(page).toHaveURL(path)
  expect(documents).toHaveLength(1)
  return response!
}

test.describe('404 statico', () => {
  // La lingua viene dall'indirizzo: browser e cookie non devono cambiare nulla
  for (const { browser, cookie } of [
    { browser: 'it-IT', cookie: null },
    { browser: 'en-GB', cookie: null },
    { browser: 'fr-FR', cookie: null },
    { browser: 'it-IT', cookie: 'en' },
    { browser: 'en-GB', cookie: 'it' },
  ]) {
    test.describe(`browser ${browser}, lingua salvata: ${cookie ?? 'nessuna'}`, () => {
      test.use({ locale: browser })
      test.beforeEach(async ({ context, baseURL }) => {
        if (cookie)
          await context.addCookies([{ name: 'i18n_locale', value: cookie, url: baseURL! }])
      })

      for (const locale of site.locales) {
        test(`/${locale}/…: solo nella lingua dell’indirizzo`, async ({ page, pageProblems }) => {
          const path = `/${locale}/sezione/inesistente?da=prova#punto`
          expect((await openNotFound(page, path)).status()).toBe(404)
          await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${locale}-`))
          await expect(page).toHaveTitle(TITLES[locale])
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(TITLES[locale])
          for (const other of site.locales.filter((code) => code !== locale)) {
            await expect(page.locator('main')).not.toContainText(TITLES[other])
            await expect(page.locator(`main a[href="/${other}"]`)).toHaveCount(0)
          }
          expect(pageProblems).toEqual([])
          await page.locator(`main a[href="/${locale}"]`).first().click()
          await expect(page).toHaveURL(`/${locale}`)
        })
      }

      test('senza lingua nell’indirizzo: tutte le lingue insieme', async ({
        page,
        pageProblems,
      }) => {
        expect((await openNotFound(page, '/inesistente')).status()).toBe(404)
        for (const locale of site.locales) {
          await expect(page.getByRole('heading', { level: 1 })).toContainText(TITLES[locale])
          await expect(page.locator(`main div[lang^="${locale}-"] a`)).toHaveAttribute(
            'href',
            `/${locale}`,
          )
        }
        expect(pageProblems).toEqual([])
      })
    })
  }

  // Cloudflare serve il file anche al suo indirizzo, con stato 200: non deve finire nei motori di ricerca
  for (const path of ['/404', ...site.locales.map((locale) => `/${locale}/404`)]) {
    test(`${path} chiesto direttamente: non indicizzabile`, async ({ page, pageProblems }) => {
      expect((await openNotFound(page, path)).status()).toBe(200)
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
      await page.goto(`${path}.html`)
      await expect(page).toHaveURL(path)
      expect(pageProblems).toEqual([])
    })
  }
})

test.describe('"/" statica', () => {
  test.skip(site.rootPage !== 'static', 'rootPage: "worker" in site/site.ts')

  for (const { browser, cookie, destination } of [
    { browser: 'it-IT', cookie: null, destination: '/it' },
    { browser: 'en-GB', cookie: null, destination: '/en' },
    { browser: 'fr-FR', cookie: null, destination: `/${site.defaultLocale}` },
    { browser: 'it-IT', cookie: 'en', destination: '/en' },
    { browser: 'en-GB', cookie: 'it', destination: '/it' },
    { browser: 'en-GB', cookie: 'fr', destination: '/en' },
  ]) {
    test.describe(`browser ${browser}, lingua salvata: ${cookie ?? 'nessuna'}`, () => {
      test.use({ locale: browser })
      test(`porta a ${destination}`, async ({ page, context, baseURL, pageProblems }) => {
        if (cookie)
          await context.addCookies([{ name: 'i18n_locale', value: cookie, url: baseURL! }])
        const response = await page.goto('/')
        await expect(page).toHaveURL(destination)
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
        // Il primo documento è il file di "/", non un redirect del Worker
        expect(response!.request().redirectedFrom()).toBeNull()
        expect(pageProblems).toEqual([])
      })
    })
  }

  test.describe('senza JavaScript', () => {
    test.use({ javaScriptEnabled: false, locale: 'en-GB' })

    test('porta alla lingua principale', async ({ page }) => {
      await page.goto('/')
      await expect(page).toHaveURL(`/${site.defaultLocale}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    })

    test('la pagina ha comunque i link a ogni lingua', async ({ request }) => {
      const html = await (await request.get('/')).text()
      for (const locale of site.locales) expect(html).toContain(`<a href="/${locale}"`)
    })
  })
})

test.describe('contatti', () => {
  for (const { path, labels, text } of [
    { path: '/it/contatti', labels: ['Nome', 'Messaggio', 'Invia'], text: /Messaggio inviato/ },
    { path: '/en/contact', labels: ['Name', 'Message', 'Send'], text: /Message sent/ },
  ] as const) {
    test(`${path}: la pagina è un file, l’invio arriva al Worker`, async ({
      page,
      pageProblems,
    }) => {
      const answers: { path: string; status: number; isFile: boolean }[] = []
      page.on('response', (response) => {
        const { pathname } = new URL(response.url())
        if (!pathname.startsWith('/api/')) return
        const isFile = 'etag' in response.headers()
        answers.push({ path: pathname, status: response.status(), isFile })
      })
      const response = await page.goto(path)
      expect(response!.headers()).toHaveProperty('etag')
      // Il file è uguale per tutti: token e verifica anti-bot si chiedono al Worker, mai scritti qui
      expect(await response!.text()).not.toMatch(/formToken|"challenge"/)

      const [name, message, submit] = labels
      const email = randomEmail()
      const button = page.getByRole('button', { name: submit })
      await expect(button).toBeEnabled()
      await page.getByLabel(name).fill('Anna Verdi')
      await page.getByLabel('Email').fill(email)
      await page.getByLabel(message).fill('Buongiorno, vorrei un preventivo.')
      await button.click()
      await expect(page.locator('#contact-result')).toHaveText(text)
      expect(answers).toEqual([
        { path: '/api/challenge', status: 200, isFile: false },
        { path: '/api/contact', status: 200, isFile: false },
      ])
      expect(await mailpitMessagesFrom(email)).toHaveLength(1)
      expect(pageProblems).toEqual([])
    })
  }

  test.describe('senza JavaScript', () => {
    test.use({ javaScriptEnabled: false })

    for (const { path, notice, submit } of [
      { path: '/it/contatti', notice: 'richiede JavaScript', submit: 'Invia' },
      { path: '/en/contact', notice: 'requires JavaScript', submit: 'Send' },
    ]) {
      test(`${path}: avviso con i contatti diretti`, async ({ page }) => {
        await page.goto(path)
        const paragraph = page.locator('noscript p')
        await expect(paragraph).toBeVisible()
        await expect(paragraph).toContainText(notice)
        await expect(paragraph.getByRole('link', { name: company.email })).toHaveAttribute(
          'href',
          `mailto:${company.email}`,
        )
        await expect(
          paragraph.getByRole('link', { name: company.telefono.display }),
        ).toHaveAttribute('href', `tel:${company.telefono.e164}`)
        await expect(page.getByRole('button', { name: submit })).toBeDisabled()
      })
    }
  })
})
