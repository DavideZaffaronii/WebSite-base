/**
 * Estensioni comuni ai test e2e: IP diverso per ogni test, controllo automatico delle pagine e dei
 * cookie.
 */
import { randomBytes } from 'node:crypto'
import { test as base, expect, type Page } from '@playwright/test'
import { isRegisteredCookie } from '../../../shared/site/cookies.ts'
import { cookies as variantRegistry } from '../../fixtures/site-variant/cookies.ts'

export { expect }

const hex = () => randomBytes(2).toString('hex')
/** Un IPv6 in un blocco /64 mai usato, così i limiti di un test non toccano gli altri. */
export const randomIp = () => `2001:db8:${hex()}:${hex()}::1`
export const randomEmail = (name = 'anna') => `${name}-${hex()}${hex()}@posta.test`

export const CLOCK_HEADER = 'x-test-clock-offset'
/**
 * I limiti di tempo del Worker (quote, DNS, provider email: site/limits.ts) valgono sulla rete di
 * Cloudflare. In locale, con la CPU occupata da browser e compilatore, si superano senza un guasto:
 * i test li allungano, così un 503 è sempre un difetto. I valori veri li provano i test unitari:
 * quello delle quote con l'orologio finto in test/unit/abuse/protected-handler.test.ts, gli altri due
 * in test/unit/contact/contact-endpoint.test.ts. Il Worker ignora un valore oltre 10
 * (server/utils/abuse/test-hooks.ts)
 */
export const TIME_LIMITS = { 'x-test-time-limit-factor': '5' }

interface Fixtures {
  clientIp: string
  /** Sposta in avanti l'orologio del Worker per tutte le richieste del test (solo ambiente locale) */
  clockOffsetMs: number
  /** Violazioni della CSP, errori JavaScript e richieste verso altri domini */
  pageProblems: string[]
}

async function watchPage(page: Page, origin: string, problems: string[]) {
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      console.error(`CSP: ${event.violatedDirective} ${event.blockedURI}`)
    })
  })
  page.on('console', (message) => {
    const text = message.text()
    // Una risposta 4xx/5xx attesa dal test non è un difetto della pagina
    if (text.startsWith('Failed to load resource')) return
    if (['error', 'warning'].includes(message.type())) problems.push(`console: ${text}`)
  })
  page.on('pageerror', (error) => problems.push(`errore: ${error.message}`))
  page.on('request', (request) => {
    const url = request.url()
    if (!url.startsWith(`${origin}/`) && !/^(?:data|blob):/.test(url)) {
      problems.push(`richiesta esterna: ${url}`)
    }
  })
}

/**
 * Il registro del progetto più il cookie di prova della configurazione alternativa, che lo estende: un
 * cookie non dice da quale dei Worker di prova arriva, e la porta non conta.
 */
const KNOWN_COOKIES = variantRegistry

/**
 * Ogni cookie rimasto alla fine di un test deve essere nel registro, da cui nascono il banner e la
 * cookie policy: vale per ogni percorso che i test del progetto provano, senza scriverlo in ognuno.
 */
function expectRegisteredCookies(names: readonly string[]) {
  const unknown = [...new Set(names)].filter((name) => !isRegisteredCookie(KNOWN_COOKIES, name))
  expect(
    unknown.sort(),
    'cookie impostati durante il test che mancano in site/cookies.ts (docs/COOKIE.md)',
  ).toEqual([])
}

export const test = base.extend<Fixtures>({
  // Il browser: i cookie scritti dal server e quelli scritti dagli script
  context: async ({ context }, use) => {
    await use(context)
    // Un test può averlo già chiuso
    const cookies = await context.cookies().catch(() => [])
    expectRegisteredCookies(cookies.map(({ name }) => name))
  },
  // Le richieste senza browser: i `Set-Cookie` di ogni risposta ricevuta
  request: async ({ request }, use) => {
    await use(request)
    const { cookies } = await request.storageState().catch(() => ({ cookies: [] }))
    expectRegisteredCookies(cookies.map(({ name }) => name))
  },
  // eslint-disable-next-line no-empty-pattern
  clientIp: async ({}, use) => use(randomIp()),
  clockOffsetMs: [0, { option: true }],
  extraHTTPHeaders: async ({ clientIp, clockOffsetMs }, use) =>
    use({
      'CF-Connecting-IP': clientIp,
      ...TIME_LIMITS,
      ...(clockOffsetMs > 0 && { [CLOCK_HEADER]: String(clockOffsetMs) }),
    }),
  pageProblems: async ({ page, baseURL }, use) => {
    const problems: string[] = []
    await watchPage(page, baseURL ?? '', problems)
    await use(problems)
    expect(problems, 'problemi rilevati nella pagina').toEqual([])
  },
})
