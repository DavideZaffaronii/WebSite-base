/** Build alternativo: risposta automatica attiva e tetto di 5 email in 24 ore (4 per le automatiche). */
import type { APIRequestContext } from '@playwright/test'
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import { company } from '../../../site/company.ts'
import { limits } from '../../../site/limits.ts'
import { site } from '../../../site/site.ts'
import { SUCCESS, submitContact } from '../support/contact.ts'
import { expect, randomEmail, test } from '../support/fixtures.ts'
import { brevoEmails, resetBrevo } from '../support/mail.ts'

/** Chi riceve i messaggi del form */
const recipient = site.email.contactRecipient ?? company.email

const DAY = 86_400_000
const base = localUrl(ports.variant)
const subjects = async () => (await brevoEmails()).map(({ subject }) => subject)

/** Ogni test usa un giorno diverso, così il tetto parte sempre da zero. */
const send = (
  request: APIRequestContext,
  day: number,
  contact: Record<string, unknown>,
  locale = 'it',
) => submitContact(request, { base, offsetMs: day * 2 * DAY, contact, envelope: { locale } })

test.beforeEach(() => resetBrevo())

test('risposta automatica: una sola per indirizzo, senza testo dell’utente', async ({
  request,
}) => {
  const email = randomEmail()
  const contact = { email, name: 'Pubblicita Occulta', message: 'Compra il mio prodotto' }
  expect((await send(request, 1, contact, 'en')).status()).toBe(200)
  await expect.poll(subjects).toEqual(['Nuovo messaggio dal sito', 'We have received your message'])
  const [notification, reply] = await brevoEmails()
  expect(notification).toMatchObject({ to: [{ email: recipient }], replyTo: { email } })
  expect(reply).toMatchObject({ to: [{ email }] })
  expect(JSON.stringify(reply)).not.toMatch(/Occulta|prodotto/)

  const alias = { ...contact, email: email.replace('@', '+altro@') }
  expect((await send(request, 1, alias)).status()).toBe(200)
  // La risposta automatica parte dopo quella al visitatore, quindi non si sa quando smettere di
  // aspettarne una di troppo. Fa da segnale quella di un invio successivo, da un altro indirizzo:
  // quando è arrivata lei, sarebbe arrivata anche l'altra. Il giorno dopo il tetto riparte da zero
  const nextEmail = randomEmail()
  expect((await send(request, 2, { email: nextEmail })).status()).toBe(200)
  await expect.poll(subjects).toContain('Abbiamo ricevuto il tuo messaggio')
  expect(await subjects()).toEqual([
    'Nuovo messaggio dal sito',
    'We have received your message',
    'Nuovo messaggio dal sito',
    'Nuovo messaggio dal sito',
    'Abbiamo ricevuto il tuo messaggio',
  ])
  expect((await brevoEmails()).at(-1)).toMatchObject({ to: [{ email: nextEmail }] })
})

test('indirizzi usa e getta: rifiutati solo dove l’elenco è acceso', async ({ request }) => {
  const contact = { email: 'anna@mailinator.com' }
  const blocked = await send(request, 5, contact)
  expect([blocked.status(), await blocked.json()]).toEqual([400, { error: 'invalid' }])
  expect(await brevoEmails()).toEqual([])
  // Nel build normale vale la scelta del progetto. Nella base l'elenco è spento e l'indirizzo passa
  const { blockDisposable } = limits.emailDomain
  const normal = await submitContact(request, { contact })
  expect(normal.status()).toBe(blockDisposable ? 400 : 200)
})

test('tetto globale: nessuna email in più e un solo avviso al titolare', async ({ request }) => {
  const results: number[] = []
  for (let index = 0; index < 6; index++) {
    const reply = await send(request, 3, { email: randomEmail() })
    results.push(reply.status())
    if (reply.status() === 200) expect(await reply.json()).toEqual(SUCCESS)
    else expect(await reply.json()).toEqual({ error: 'unavailable' })
    // Senza almeno una risposta automatica nel conteggio il tetto scatterebbe un invio più tardi
    if (index === 0) await expect.poll(subjects).toHaveLength(2)
  }
  expect(results.slice(-2)).toEqual([503, 503])
  const alert = 'Tetto giornaliero di email raggiunto'
  // Cinque email più l'avviso, qualunque sia l'ordine in cui arrivano
  await expect.poll(subjects).toHaveLength(6)
  const sent = await subjects()
  expect(sent.filter((subject) => subject !== alert)).toHaveLength(5)
  expect(sent.filter((subject) => subject === alert)).toHaveLength(1)

  // Il giorno dopo si riparte
  expect((await send(request, 4, { email: randomEmail() })).status()).toBe(200)
})
