import type { Page } from '@playwright/test'
import { company } from '../../site/company.ts'
import { limits } from '../../site/limits.ts'
import { site } from '../../site/site.ts'
import { localUrl, ports } from '../../scripts/lib/e2e-ports.ts'
import { siteText } from '../helpers/texts.ts'
import { expect, randomEmail, randomIp, test } from './support/fixtures.ts'
import { tightestWindow } from './support/limits.ts'
import { OWNER_EMAILS, brevoAttempts, mailpitMessagesFrom, resetBrevo } from './support/mail.ts'

const DAY = 86_400_000

/** Il form di contatto: in un progetto la pagina può averne altri, es. la newsletter nel piè di pagina */
const form = (page: Page) => page.locator('#contact-form')

/**
 * Apre la pagina e attende che il form sia attivo. Prima il pulsante è disattivato: un Tab lo salterebbe
 * e una rete tolta in quel momento fermerebbe la pagina, non l'invio. Chi scrive prima ha un test suo.
 */
async function openForm(page: Page, path = '/it/contatti', button = 'Invia') {
  await page.goto(path)
  await expect(form(page).getByRole('button', { name: button, exact: true })).toBeEnabled()
}

async function fillForm(page: Page, email: string, message = 'Buongiorno, vorrei un preventivo.') {
  await form(page).getByLabel('Nome', { exact: true }).fill('Anna Verdi')
  await form(page).getByLabel('Email', { exact: true }).fill(email)
  await form(page).getByLabel('Messaggio', { exact: true }).fill(message)
}
const send = (page: Page) => form(page).getByRole('button', { name: 'Invia', exact: true }).click()
/** Zona degli esiti, letta dagli screen reader */
const outcome = (page: Page) => page.locator('#contact-result')

test('invio valido: arriva l’email con il Reply-To di chi scrive', async ({
  page,
  pageProblems,
}) => {
  const email = randomEmail()
  await openForm(page)
  await fillForm(page, email)
  await form(page)
    .getByLabel(/^Telefono($| \()/)
    .fill('333 1234567')
  await expect(form(page).getByRole('checkbox')).not.toBeChecked()
  await send(page)
  await expect(outcome(page)).toHaveText(/Messaggio inviato/)
  await expect(outcome(page)).toHaveAttribute('aria-live', 'polite')
  // Chi usa la tastiera resta dov'era
  await expect(form(page).getByRole('button', { name: 'Invia', exact: true })).toBeFocused()
  await expect(form(page).getByLabel('Messaggio', { exact: true })).toHaveValue('')

  const messages = await mailpitMessagesFrom(email)
  expect(messages).toHaveLength(1)
  expect(messages[0]).toMatchObject({
    From: { Name: site.email.sender.name, Address: site.email.sender.address },
    To: [{ Address: site.email.contactRecipient ?? company.email }],
    ReplyTo: [{ Name: '', Address: email }],
    Subject: OWNER_EMAILS.contact,
  })
  expect(messages[0]!.Text).toContain('Buongiorno, vorrei un preventivo.')
  expect(messages[0]!.Text).toContain('+393331234567')
  expect(messages[0]!.Text).toContain(OWNER_EMAILS.noMarketing)
  expect(pageProblems).toEqual([])
})

test('dopo un invio riuscito se ne può fare un altro, con una nuova verifica', async ({
  page,
  extraHTTPHeaders,
}) => {
  // La stessa persona due volte, dallo stesso indirizzo e dallo stesso IP: è il caso da provare. Solo se
  // il progetto ammette un invio solo per ciascuno, il secondo arriva da un altro indirizzo e un altro IP
  const allowsTwo = [limits.quotas.contactPerIp, limits.quotas.contactPerSender].every(
    (quota) => tightestWindow(quota).limit >= 2,
  )
  const sender = randomEmail()
  await openForm(page)
  for (let index = 1; index <= 2; index++) {
    const email = allowsTwo ? sender : randomEmail()
    if (!allowsTwo) {
      await page.setExtraHTTPHeaders({ ...extraHTTPHeaders, 'CF-Connecting-IP': randomIp() })
    }
    await fillForm(page, email)
    await send(page)
    await expect(outcome(page)).toHaveText(/Messaggio inviato/)
    expect(await mailpitMessagesFrom(email)).toHaveLength(allowsTwo ? index : 1)
  }
})

test('rete lenta: l’invio non viene scartato come troppo veloce', async ({ page }) => {
  // La richiesta della verifica impiega 2 secondi ad arrivare al server, che conta il tempo minimo
  // di compilazione da quando la riceve: il form deve aspettare a partire dalla risposta
  await page.route('**/api/challenge', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    await route.continue()
  })
  const email = randomEmail()
  await openForm(page)
  await fillForm(page, email)
  await send(page)
  await expect(outcome(page)).toHaveText(/Messaggio inviato/)
  expect(await mailpitMessagesFrom(email)).toHaveLength(1)
})

test('campi non validi: errori accanto ai campi, nulla viene inviato', async ({ page }) => {
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/contact')) sent.push(request.url())
  })
  await openForm(page)
  await form(page).getByLabel('Email', { exact: true }).fill('anna@')
  const { maxLinks } = limits.content
  await form(page)
    .getByLabel('Messaggio', { exact: true })
    .fill(`Vedi ${'https://a.test '.repeat(maxLinks + 1)}`)
  await send(page)

  const name = form(page).getByLabel('Nome', { exact: true })
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(name).toHaveAccessibleDescription('Compila questo campo.')
  await expect(name).toBeFocused()
  await expect(form(page).getByLabel('Email', { exact: true })).toHaveAccessibleDescription(
    /email valido/,
  )
  await expect(form(page).getByLabel('Messaggio', { exact: true })).toHaveAccessibleDescription(
    new RegExp(`massimo ${maxLinks} link`),
  )
  await expect(outcome(page)).toHaveText('Correggi i 3 campi con un messaggio di errore.')
  // Il testo scritto resta al suo posto
  await expect(form(page).getByLabel('Email', { exact: true })).toHaveValue('anna@')
  expect(sent).toEqual([])
})

test('ciò che si scrive prima che JavaScript sia pronto non va perso', async ({ page }) => {
  let release: () => void = () => undefined
  const scripts = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/_nuxt/*.js', async (route) => {
    await scripts
    await route.continue()
  })
  await page.goto('/it/contatti', { waitUntil: 'commit' })
  const button = form(page).getByRole('button', { name: 'Invia', exact: true })
  await expect(button).toBeDisabled()
  const email = randomEmail()
  await fillForm(page, email)
  await form(page).getByRole('checkbox').check()
  await expect(form(page).getByRole('checkbox')).toBeFocused()
  release()
  await expect(button).toBeEnabled()
  // Vue riusa gli elementi già presenti: chi sta compilando non perde nemmeno il punto in cui era
  await expect(form(page).getByRole('checkbox')).toBeFocused()
  await expect(form(page).getByLabel('Nome', { exact: true })).toHaveValue('Anna Verdi')
  await expect(form(page).getByLabel('Email', { exact: true })).toHaveValue(email)
  await expect(form(page).getByLabel('Messaggio', { exact: true })).toHaveValue(/preventivo/)
  await expect(form(page).getByRole('checkbox')).toBeChecked()
  // E parte davvero ciò che si vede
  await send(page)
  await expect(outcome(page)).toHaveText(/Messaggio inviato/)
  const [message] = await mailpitMessagesFrom(email)
  expect(message!.Text).toContain('Buongiorno, vorrei un preventivo.')
})

test('la pagina è adatta a tastiera, telefono e screen reader', async ({ page }) => {
  await openForm(page, '/en/contact', 'Send')
  await expect(form(page).getByLabel('Name', { exact: true })).toHaveAttribute(
    'autocomplete',
    'name',
  )
  await expect(form(page).getByLabel('Email', { exact: true })).toHaveAttribute('type', 'email')
  await expect(form(page).getByLabel(/^Phone($| \()/)).toHaveAttribute('inputmode', 'tel')
  await expect(
    form(page).getByRole('link', { name: 'Read the privacy policy', exact: true }),
  ).toHaveAttribute('href', site.legalPages.privacy.en)
  // Il campo trappola non deve essere raggiungibile
  await expect(form(page).getByRole('textbox')).toHaveCount(4)
  await form(page).getByLabel('Message', { exact: true }).focus()
  await page.keyboard.press('Tab')
  await expect(form(page).getByRole('checkbox')).toBeFocused()
  await expect(form(page).getByRole('checkbox')).not.toBeChecked()
  await page.keyboard.press('Tab')
  await expect(form(page).getByRole('button', { name: 'Send', exact: true })).toBeFocused()
})

test('chi usa uno screen reader sente quando l’invio parte e com’è finito', async ({ page }) => {
  let release: () => void = () => undefined
  const answered = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/api/contact', async (route) => {
    await answered
    await route.fulfill({ json: { ok: true } })
  })
  await openForm(page)
  await fillForm(page, 'anna@posta.test')
  await send(page)
  await expect(outcome(page)).toHaveText('Invio in corso…')
  // Una seconda pressione durante l'invio non ha effetto
  await page.keyboard.press('Enter')
  await expect(form(page).getByRole('button', { name: 'Invia', exact: true })).toBeFocused()
  release()
  await expect(outcome(page)).toHaveText(/Messaggio inviato/)
})

for (const [retryAfter, wait] of [
  ['540', 'tra 9 minuti'],
  ['86400', 'tra 24 ore'],
] as const) {
  test(`troppi invii: messaggio comprensibile, riprova ${wait}`, async ({ page }) => {
    await page.route('**/api/contact', (route) =>
      route.fulfill({
        status: 429,
        headers: { 'Retry-After': retryAfter },
        json: { error: 'rate_limited' },
      }),
    )
    await openForm(page)
    await fillForm(page, randomEmail())
    await send(page)
    await expect(outcome(page)).toContainText(`Riprova ${wait},`)
    await expect(form(page).getByLabel('Messaggio', { exact: true })).not.toHaveValue('')
  })
}

test('rete assente: errore chiaro, senza perdere il testo', async ({ page, context }) => {
  await openForm(page)
  await fillForm(page, randomEmail())
  await context.setOffline(true)
  await send(page)
  await expect(outcome(page)).toHaveText(/Controlla la rete/)
  await expect(form(page).getByLabel('Messaggio', { exact: true })).not.toHaveValue('')
})

test('rete caduta prima di scaricare il calcolo della verifica: stesso errore, non un guasto', async ({
  page,
}) => {
  // Il worker di ALTCHA si scarica dopo la challenge: su una rete instabile può mancare solo quello
  let failures = 0
  await page.route('**/_nuxt/pbkdf2-*.js', (route) => {
    failures++
    return route.abort('internetdisconnected')
  })
  await openForm(page)
  await fillForm(page, randomEmail())
  await send(page)
  await expect(outcome(page)).toHaveText(/Controlla la rete/)
  expect(failures).toBeGreaterThan(0)
  await expect(form(page).getByLabel('Messaggio', { exact: true })).not.toHaveValue('')
})

// La verifica comincia da sola quando si entra nel form: se la rete manca in quel momento nessuno lo
// vede, e quando torna il primo invio deve riuscire
for (const [missing, pattern] of [
  ['la richiesta della verifica', '**/api/challenge'],
  ['i file scaricati quando si usa il form', '**/_nuxt/*.js'],
  ['il calcolo della verifica', '**/_nuxt/pbkdf2-*.js'],
] as const) {
  test(`rete tornata dopo aver perso ${missing}: il primo invio riesce`, async ({ page }) => {
    await openForm(page)
    await page.route(pattern, (route) => route.abort('internetdisconnected'))
    const failed = page.waitForEvent('requestfailed')
    await form(page).getByLabel('Nome', { exact: true }).focus()
    await failed
    // Anche gli altri file chiesti insieme sono già falliti
    await page.waitForLoadState('networkidle')
    await page.unroute(pattern)

    const email = randomEmail()
    await fillForm(page, email)
    await send(page)
    await expect(outcome(page)).toHaveText(/Messaggio inviato/)
    expect(await mailpitMessagesFrom(email)).toHaveLength(1)
  })
}

test('calcolo della verifica bloccato dalla CSP: è un guasto del sito, non della rete', async ({
  page,
}) => {
  // Per il browser è lo stesso evento di un file non scaricato, ma riprovare non servirebbe: chi
  // scrive deve vedere i contatti diretti
  await page.route('**/it/contatti', async (route) => {
    const response = await route.fetch()
    const policy = response.headers()['content-security-policy'] ?? ''
    const blocking = policy.replace(/worker-src[^;]*/, "worker-src 'none'")
    expect(blocking).not.toBe(policy)
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'content-security-policy': blocking },
    })
  })
  const violations: string[] = []
  page.on('console', (message) => {
    if (message.text().includes('worker-src')) violations.push(message.text())
  })
  await openForm(page)
  await fillForm(page, randomEmail())
  await send(page)
  await expect(outcome(page)).toHaveText(/Scrivici per email o chiamaci/)
  expect(violations.length).toBeGreaterThan(0)
  await expect(form(page).getByLabel('Messaggio', { exact: true })).not.toHaveValue('')
})

test.describe('senza JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('il form non invia nulla e mostra i contatti diretti', async ({ page }) => {
    const requests: string[] = []
    page.on('request', (request) => {
      if (request.method() !== 'GET') requests.push(request.url())
    })
    await page.goto('/it/contatti')
    const notice = page.locator('noscript p')
    await expect(notice).toContainText('richiede JavaScript')
    await expect(notice.getByRole('link', { name: company.email, exact: true })).toHaveAttribute(
      'href',
      `mailto:${company.email}`,
    )
    await expect(
      notice.getByRole('link', { name: company.telefono.display, exact: true }),
    ).toHaveAttribute('href', `tel:${company.telefono.e164}`)
    await fillForm(page, 'anna@posta.test')
    await expect(form(page).getByRole('button', { name: 'Invia', exact: true })).toBeDisabled()
    // Anche Invio dalla tastiera non deve far partire il form
    await form(page).getByLabel('Nome', { exact: true }).press('Enter')
    await expect(page).toHaveURL('/it/contatti')
    expect(requests).toEqual([])
  })
})

test.describe('provider email non raggiungibile', () => {
  // Orologio lontano da quello degli altri test: il tetto giornaliero di questo build è basso
  test.use({ baseURL: localUrl(ports.variant), clockOffsetMs: 10 * DAY })
  test.afterEach(() => resetBrevo())

  for (const mode of ['error', 'hang'] as const) {
    test(`${mode}: errore con i contatti diretti, mai un falso "inviato"`, async ({ page }) => {
      await resetBrevo(mode)
      await openForm(page)
      await page
        .getByRole('button', { name: siteText('consent.banner.rejectAll'), exact: true })
        .click()
      await fillForm(page, randomEmail())
      await send(page)
      await expect(outcome(page)).toHaveText(/Scrivici per email o chiamaci/)
      await expect(page.getByText('Messaggio inviato')).toHaveCount(0)
      // L'errore viene davvero dal provider, non da un limite scattato prima
      expect(await brevoAttempts()).toBe(1)
      await expect(form(page).getByLabel('Messaggio', { exact: true })).not.toHaveValue('')
      await expect(
        page.locator('main').getByRole('link', { name: company.email, exact: true }),
      ).toBeVisible()
    })
  }
})
