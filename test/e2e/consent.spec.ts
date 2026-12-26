import type { Page } from '@playwright/test'
import { categoriesNeedingConsent, isRegisteredCookie } from '../../shared/site/cookies.ts'
import { localUrl, ports } from '../../scripts/lib/e2e-ports.ts'
import { cookies as registry } from '../../site/cookies.ts'
import { site } from '../../site/site.ts'
import { cookies as variantRegistry } from '../fixtures/site-variant/cookies.ts'
import { FIXTURE_COOKIE } from '../fixtures/site-variant/names.ts'
import { siteText } from '../helpers/texts.ts'
import { expect, randomEmail, test } from './support/fixtures.ts'
import { navigate, waitForHydration } from './support/page.ts'

const DAY_SECONDS = 86_400
/** Testi del banner e delle preferenze */
const text = (key: string) => siteText(`consent.${key}`)
const banner = (page: Page) => page.getByRole('region', { name: text('banner.title'), exact: true })
const preferences = (page: Page) =>
  page.getByRole('dialog', { name: text('preferences.title'), exact: true })
/** Un pulsante del banner: il progetto può averne di simili nelle sue pagine */
const bannerButton = (page: Page, name: keyof typeof BUTTONS) =>
  banner(page).getByRole('button', { name: text(BUTTONS[name]), exact: true })
const BUTTONS = {
  accept: 'banner.acceptAll',
  reject: 'banner.rejectAll',
  manage: 'banner.manage',
  close: 'banner.close',
} as const
/** Tutto ciò che si può accettare: la categoria di prova più quelle del progetto */
const ALL_CATEGORIES = ['necessary', ...categoriesNeedingConsent(variantRegistry)]
/** Attende il banner fermo: per 250 ms dopo la comparsa sta ancora salendo, semitrasparente. */
async function waitForBanner(page: Page) {
  await expect(banner(page)).toBeVisible()
  await expect(banner(page)).toHaveCSS('opacity', '1')
}
const consentCookie = async (page: Page) =>
  (await page.context().cookies()).find(({ name }) => name === 'cc_cookie')

/** Il pulsante per riaprire le preferenze lo mette ogni progetto: qui si usa lo stesso evento. */
const showPreferences = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector('#__nuxt') as unknown as {
      __vue_app__: { $nuxt: { callHook: (name: string) => void } }
    }
    root.__vue_app__.$nuxt.callHook('consent:show-preferences')
  })

/**
 * Il banner non c'è, e non perché debba ancora arrivare: le preferenze si aprono solo dopo che la
 * libreria ha deciso se mostrarlo, e se c'è resta visibile dietro (lo verifica il test sulle preferenze).
 */
async function expectNoBanner(page: Page) {
  await waitForHydration(page)
  await showPreferences(page)
  await expect(preferences(page)).toBeVisible()
  await expect(banner(page)).toBeHidden()
}

test.describe('solo cookie tecnici', () => {
  test('nessun banner, e i cookie impostati sono tutti nel registro', async ({ page, context }) => {
    test.skip(categoriesNeedingConsent(registry).length > 0, 'il progetto usa cookie non tecnici')
    await page.goto('/')
    await expect(page).toHaveURL('/it')
    await navigate(page, '/it/contatti')
    const form = page.locator('#contact-form')
    await form.getByLabel('Nome', { exact: true }).fill('Anna')
    await form.getByLabel('Email', { exact: true }).fill(randomEmail())
    await waitForHydration(page)
    await page.waitForLoadState('networkidle')
    await expect(page.locator('#cc-main')).toHaveCount(0)

    const names = (await context.cookies()).map(({ name }) => name)
    expect(names.filter((name) => !isRegisteredCookie(registry, name))).toEqual([])
    // Unica memoria usata oltre ai cookie: la posizione di scorrimento, fino alla chiusura della scheda
    const stored = await page.evaluate(() => [
      Object.keys(localStorage),
      Object.keys(sessionStorage).filter((key) => key !== 'vue-router:scroll'),
    ])
    expect(stored).toEqual([[], []])
  })
})

test.describe('con cookie non tecnici', () => {
  test.use({ baseURL: localUrl(ports.variant) })

  // Accettando partirebbero gli script dei servizi veri del progetto: i test non devono contattarli, né
  // gonfiare le sue statistiche. Prima del consenso una richiesta esterna la segnala `pageProblems`
  test.beforeEach(({ context }) =>
    context.route(
      ({ hostname }) => !/^(?:127\.0\.0\.1|(?:.+\.)?localhost)$/.test(hostname),
      (route) => route.abort(),
    ),
  )

  test('"Rifiuta" ha la stessa evidenza di "Accetta" e il sito resta usabile', async ({
    page,
    pageProblems,
  }) => {
    await page.goto('/it')
    await waitForBanner(page)
    const look = (name: 'accept' | 'reject') =>
      bannerButton(page, name).evaluate((button) => {
        const { width, height } = button.getBoundingClientRect()
        const { backgroundColor, color, fontSize, fontWeight, border } = getComputedStyle(button)
        return { width, height, backgroundColor, color, fontSize, fontWeight, border }
      })
    expect(await look('reject')).toEqual(await look('accept'))
    await expect(
      banner(page).getByRole('link', { name: text('cookiePolicy'), exact: true }),
    ).toHaveAttribute('href', site.legalPages.cookie.it)
    // Nessun cookie prima della scelta, a parte quelli tecnici
    expect(await consentCookie(page)).toBeUndefined()
    const technical = variantRegistry.filter(({ category }) => category === 'necessary')
    const early = (await page.context().cookies()).map(({ name }) => name)
    expect(early.filter((name) => !isRegisteredCookie(technical, name))).toEqual([])
    // Il banner non copre la pagina: si scrive in un form, si segue un link
    await page.goto('/it/contatti')
    await waitForBanner(page)
    const name = page.locator('#contact-form').getByLabel('Nome', { exact: true })
    await name.click()
    await page.keyboard.type('Anna')
    await expect(name).toHaveValue('Anna')
    await page.goto('/it/pagina-inesistente')
    await waitForBanner(page)
    await page.locator('main a[href="/it"]').first().click()
    await expect(page).toHaveURL('/it')
    await expect(banner(page)).toBeVisible()
    expect(pageProblems).toEqual([])
  })

  for (const [choice, categories] of [
    ['accept', ALL_CATEGORIES],
    ['reject', ['necessary']],
    ['close', ['necessary']],
  ] as const) {
    test(`"${text(BUTTONS[choice])}": il server rinnova il cookie e il banner non torna`, async ({
      page,
    }) => {
      await page.goto('/it')
      const renewal = page.waitForResponse('**/api/consent')
      await bannerButton(page, choice).click()
      const response = await renewal
      expect(response.status()).toBe(200)
      expect((await response.allHeaders())['set-cookie']).toMatch(/^cc_cookie=.+Expires=.+GMT/)
      await expect(banner(page)).toBeHidden()

      const matching = (await page.context().cookies()).filter(({ name }) => name === 'cc_cookie')
      expect(matching).toHaveLength(1)
      const [cookie] = matching
      expect(JSON.parse(decodeURIComponent(cookie!.value))).toMatchObject({
        categories,
        revision: site.policyVersion,
      })
      const days = (cookie!.expires - Date.now() / 1000) / DAY_SECONDS
      expect(Math.round(days)).toBe(184)
      // Tutti i cookie presenti dopo la scelta, non solo quello del consenso, sono nel registro
      const names = (await page.context().cookies()).map(({ name }) => name)
      expect(names).toContain('cc_cookie')
      expect(names.filter((name) => !isRegisteredCookie(variantRegistry, name))).toEqual([])

      await page.reload()
      await expectNoBanner(page)
    })
  }

  test('su un nome a dominio il rinnovo non crea un secondo cookie', async ({ page, context }) => {
    // Con 127.0.0.1 il browser non distingue: serve un nome con un punto, come in produzione.
    // `www.localhost` porta sempre a questo computer
    const origin = `http://www.localhost:${ports.variant}`
    // Il Worker locale accetta richieste solo da localhost e 127.0.0.1: la richiesta del browser
    // gli arriva con quell'origine, e la sua risposta torna al browser così com'è
    await page.route('**/api/consent', async (route) => {
      const response = await route.fetch({
        url: `${localUrl(ports.variant)}/api/consent`,
        headers: { ...route.request().headers(), origin: localUrl(ports.variant) },
      })
      await route.fulfill({ response })
    })
    await page.goto(`${origin}/it`)
    const renewal = page.waitForResponse('**/api/consent')
    await bannerButton(page, 'accept').click()
    const response = await renewal
    expect(response.status()).toBe(200)
    await response.finished()

    const matching = (await context.cookies(origin)).filter(({ name }) => name === 'cc_cookie')
    // Uno solo, legato al sito: con `Domain=…` Playwright lo mostrerebbe come `.www.localhost`
    expect(matching.map(({ domain }) => domain)).toEqual(['www.localhost'])
  })

  test('se il rinnovo non riesce la scelta vale lo stesso', async ({ page }) => {
    await page.route('**/api/consent', (route) => route.abort())
    await page.goto('/it')
    await bannerButton(page, 'reject').click()
    await expect(banner(page)).toBeHidden()
    expect(await consentCookie(page)).toBeDefined()
    await page.reload()
    await expectNoBanner(page)
  })

  test('una nuova versione delle informative richiede di nuovo il consenso', async ({
    page,
    context,
    baseURL,
  }) => {
    await page.goto('/it')
    const renewal = page.waitForResponse('**/api/consent')
    await bannerButton(page, 'accept').click()
    await (await renewal).finished()
    await expect(banner(page)).toBeHidden()
    const cookie = (await consentCookie(page))!
    const outdated = { ...JSON.parse(decodeURIComponent(cookie.value)), revision: 0 }
    await context.addCookies([
      { name: 'cc_cookie', value: encodeURIComponent(JSON.stringify(outdated)), url: baseURL },
    ])
    await page.reload()
    await expect(banner(page)).toBeVisible()
    await expect(banner(page)).toContainText(text('banner.revision'))
  })

  test('preferenze: nulla di preselezionato, elenco dei cookie dal registro', async ({ page }) => {
    await page.goto('/it')
    await bannerButton(page, 'manage').click()
    const dialog = preferences(page)
    await expect(dialog).toBeVisible()
    // Aprire le preferenze non nasconde il banner: su questo conta expectNoBanner()
    await expect(banner(page)).toBeVisible()
    await expect(
      dialog.getByRole('checkbox', { name: text('categories.analytics.title'), exact: true }),
    ).not.toBeChecked()
    await expect(
      dialog.getByRole('checkbox', { name: text('categories.necessary.title'), exact: true }),
    ).toBeDisabled()
    await dialog
      .getByRole('button', { name: text('categories.analytics.title'), exact: true })
      .click()
    // Senza `exact`: su uno schermo stretto il CSS del banner scrive prima il titolo della colonna
    await expect(dialog.getByRole('cell', { name: FIXTURE_COOKIE.name })).toBeVisible()
    await expect(dialog.getByRole('cell', { name: FIXTURE_COOKIE.purpose.it })).toBeVisible()
  })

  test('il banner non nasconde l’elemento attivo a chi usa la tastiera', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/it/contatti')
    await waitForBanner(page)
    const links = page.locator('main').getByRole('link')
    for (const link of await links.all()) {
      await link.focus()
      const isCovered = await link.evaluate((element) => {
        const { left, top, height } = element.getBoundingClientRect()
        const visible = document.elementFromPoint(left + 2, top + height / 2)
        return visible?.closest('#cc-main') !== null
      })
      expect(isCovered, await link.innerText()).toBe(false)
    }
  })

  test('se nessuno sta usando la pagina il banner riceve il focus, ma con Tab se ne esce', async ({
    page,
  }) => {
    await page.goto('/it/contatti')
    await waitForBanner(page)
    // Così gli screen reader lo annunciano
    await expect(banner(page)).toBeFocused()
    const isInBanner = () => banner(page).evaluate((element) => element.matches(':focus-within'))
    const stops = await banner(page).locator('a[href], button').count()
    for (const key of ['Tab', 'Shift+Tab']) {
      await banner(page).focus()
      // Uno in più di quanti sono: il primo Tab porta sul primo elemento, l'ultimo fuori
      for (let index = 0; index <= stops && (await isInBanner()); index++) {
        await page.keyboard.press(key)
      }
      expect(await isInBanner(), key).toBe(false)
    }
    await expect(banner(page)).toBeVisible()
  })

  test('chi sta già scrivendo quando compare il banner non perde né il focus né il testo', async ({
    page,
  }) => {
    let release: () => void = () => undefined
    const released = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/_nuxt/*.js', async (route) => {
      const response = await route.fetch()
      // Solo i file della libreria del banner
      if ((await response.text()).includes('cc-main')) await released
      await route.fulfill({ response })
    })
    await page.goto('/it/contatti', { waitUntil: 'commit' })
    const name = page.locator('#contact-form').getByLabel('Nome', { exact: true })
    await name.fill('Anna')
    await waitForHydration(page)
    await expect(banner(page)).toHaveCount(0)
    release()
    // I file già richiesti arrivano, i prossimi non passano più da qui
    await page.unrouteAll({ behavior: 'wait' })
    // Si continua a scrivere finché il banner non è comparso e fermo, e ancora un po' dopo: la libreria
    // sposta il focus 200 ms dopo averlo mostrato
    let text = 'Anna'
    const type = async () => {
      text += 'a'
      await page.keyboard.type('a', { delay: 20 })
    }
    await expect
      .poll(
        async () => {
          await type()
          return banner(page).evaluateAll(
            ([element]) => element && getComputedStyle(element).opacity,
          )
        },
        { intervals: [10] },
      )
      .toBe('1')
    for (let index = 0; index < 20; index++) await type()
    await expect(name).toBeFocused()
    await expect(name).toHaveValue(text)

    // Chi va a scegliere torna poi dov'era
    await bannerButton(page, 'reject').click()
    await expect(banner(page)).toBeHidden()
    await expect(name).toBeFocused()
  })

  test('chiuso il banner il focus torna dov’era prima di usarlo', async ({ page }) => {
    await page.goto('/it/contatti')
    await waitForBanner(page)
    await expect(banner(page)).toBeFocused()
    // Il campo si usa dopo la comparsa del banner, che la libreria ricorda come punto a cui tornare
    const email = page.locator('#contact-form').getByLabel('Email', { exact: true })
    await email.click()
    await bannerButton(page, 'reject').focus()
    await page.keyboard.press('Enter')
    await expect(banner(page)).toBeHidden()
    await expect(email).toBeFocused()
  })

  /** Dov'è il focus, o `null` se non è su nessun elemento della pagina */
  const focused = (page: Page) =>
    page.evaluate(() => {
      const active = document.activeElement
      if (!active || active === document.body) return null
      return `${active.closest('#cc-main') ? 'banner' : 'pagina'}: ${active.outerHTML.slice(0, 120)}`
    })

  for (const choice of ['accept', 'reject', 'close', 'preferences'] as const) {
    test(`chi sceglie da tastiera a pagina appena aperta riparte dall’inizio: ${choice}`, async ({
      page,
    }) => {
      await page.goto('/it/contatti')
      await waitForBanner(page)
      await expect(banner(page)).toBeFocused()
      if (choice === 'preferences') {
        await bannerButton(page, 'manage').focus()
        await page.keyboard.press('Enter')
        // La libreria porta il focus nella finestra poco dopo averla mostrata: si sceglie da lì
        await expect(preferences(page).locator(':focus')).toHaveCount(1)
        await preferences(page)
          .getByRole('button', { name: text('banner.rejectAll'), exact: true })
          .focus()
      } else {
        await bannerButton(page, choice).focus()
      }
      await page.keyboard.press('Enter')
      await expect(banner(page)).toBeHidden()
      await expect(preferences(page)).toBeHidden()
      // Il banner è l'ultima cosa della pagina: senza un posto a cui tornare, il primo Tab uscirebbe
      // dal documento, verso la barra del browser
      await page.keyboard.press('Tab')
      const afterChoice = await focused(page)
      expect(afterChoice).toMatch(/^pagina: /)

      // Come su una pagina in cui il banner non è mai comparso
      await page.reload()
      await expectNoBanner(page)
      await page.keyboard.press('Escape')
      await expect(preferences(page)).toBeHidden()
      await page.reload()
      await waitForHydration(page)
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe(afterChoice)
    })
  }

  test('la finestra delle preferenze trattiene il focus e con Esc lo restituisce', async ({
    page,
  }) => {
    await page.goto('/it/contatti')
    await waitForBanner(page)
    await bannerButton(page, 'manage').focus()
    await page.keyboard.press('Enter')
    const dialog = preferences(page)
    await expect(dialog).toBeVisible()
    // La libreria ci porta il focus poco dopo averla mostrata
    await expect(dialog.locator(':focus')).toHaveCount(1)
    const stops = await dialog.locator('a[href], button, input').count()
    expect(stops).toBeGreaterThan(3)
    for (const key of ['Tab', 'Shift+Tab']) {
      // Più di un giro completo: è una finestra modale, il focus non deve uscirne
      for (let index = 0; index < stops + 2; index++) {
        await page.keyboard.press(key)
        await expect(dialog.locator(':focus'), `${key} ${index}`).toHaveCount(1)
      }
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(bannerButton(page, 'manage')).toBeFocused()
    await expect(banner(page)).toBeVisible()
  })

  test('le preferenze si aprono anche se il banner non si era caricato', async ({ page }) => {
    let isBlocked = true
    let failures = 0
    // L'evento con cui Vite segnala un `import()` non riuscito. Contare le richieste bloccate non basta:
    // la prima è solo il precaricamento, e il banner ci proverebbe dopo
    await page.exposeFunction('reportFailedImport', () => void failures++)
    await page.addInitScript(() => {
      const { reportFailedImport } = window as unknown as { reportFailedImport: () => void }
      window.addEventListener('vite:preloadError', () => reportFailedImport())
    })
    await page.route('**/_nuxt/*.js', async (route) => {
      const response = await route.fetch()
      // Solo i file della libreria del banner
      if (!isBlocked || !(await response.text()).includes('cc-main')) {
        return route.fulfill({ response })
      }
      return route.abort()
    })
    await page.goto('/it')
    await expect.poll(() => failures).toBeGreaterThan(0)
    await expect(banner(page)).toHaveCount(0)
    isBlocked = false
    await showPreferences(page)
    await expect(preferences(page)).toBeVisible()
  })

  test('revocare il consenso cancella i cookie della categoria', async ({
    page,
    context,
    baseURL,
  }) => {
    await page.goto('/it')
    const renewal = page.waitForResponse('**/api/consent')
    await bannerButton(page, 'accept').click()
    await (await renewal).finished()
    await expect(banner(page)).toBeHidden()
    await context.addCookies([{ name: FIXTURE_COOKIE.example, value: '1', url: baseURL }])
    await showPreferences(page)
    const dialog = preferences(page)
    // La pagina si ricarica per fermare gli script già attivi
    const reload = page.waitForEvent('load')
    await dialog.getByRole('button', { name: text('banner.rejectAll'), exact: true }).click()
    await reload
    const names = (await context.cookies()).map(({ name }) => name)
    expect(names).not.toContain(FIXTURE_COOKIE.example)
    expect(JSON.parse(decodeURIComponent((await consentCookie(page))!.value))).toMatchObject({
      categories: ['necessary'],
    })
  })
})

test.describe('"/" come file statico', () => {
  test.use({ baseURL: localUrl(ports.variant), locale: 'en-GB' })

  test('rileva la lingua nel browser, solo la prima volta', async ({
    page,
    context,
    pageProblems,
  }) => {
    await page.goto('/')
    await expect(page).toHaveURL('/en')
    // Anche il sito può riscrivere il cookie della lingua mentre si attiva
    await waitForHydration(page)
    const [cookie] = (await context.cookies()).filter(({ name }) => name === 'i18n_locale')
    expect(cookie).toMatchObject({ value: 'en', sameSite: 'Lax' })
    await context.addCookies([{ ...cookie!, value: 'it' }])
    await page.goto('/')
    await expect(page).toHaveURL('/it')
    expect(pageProblems).toEqual([])
  })

  test.describe('senza JavaScript', () => {
    test.use({ javaScriptEnabled: false })
    test('porta alla lingua predefinita', async ({ page }) => {
      await page.goto('/')
      await expect(page).toHaveURL(`/${site.defaultLocale}`)
    })
  })
})
