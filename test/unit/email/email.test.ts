import { afterEach, describe, expect, it, vi } from 'vitest'
import { capAlertEmail } from '../../../server/emails/cap-alert.ts'
import { contactAutoReplyEmail } from '../../../server/emails/contact-auto-reply.ts'
import { contactNotificationEmail } from '../../../server/emails/contact-notification.ts'
import { emailMessageSchema, type EmailMessage } from '../../../server/utils/email/message.ts'
import { defineEmailTemplate } from '../../../server/utils/email/template.ts'
import {
  brevoTransport,
  consoleTransport,
  mailpitTransport,
} from '../../../server/utils/email/transports.ts'

const sender = { name: 'Azienda', address: 'noreply@mail.azienda.test' }
const message: EmailMessage = {
  to: 'info@azienda.test',
  replyTo: 'anna@posta.test',
  subject: 'Oggetto',
  html: '<p>Ciao</p>',
  text: 'Ciao',
  tag: 'contact',
}
const signal = () => AbortSignal.timeout(1000)

/** Finto provider: restituisce lo stato indicato e conserva l'ultima richiesta. */
function provider(status: number, body: object = {}) {
  const fetcher = vi.fn((_url: string, _init: RequestInit) =>
    Promise.resolve(Response.json(body, { status })),
  )
  vi.stubGlobal('fetch', fetcher)
  return () => {
    const [url, init] = fetcher.mock.calls[0]!
    return {
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    }
  }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Brevo', () => {
  it('riceve JSON strutturato, con chiave solo nell’intestazione', async () => {
    const request = provider(201, { messageId: '1' })
    await brevoTransport('chiave-di-prova').send(message, sender, signal())
    expect(request().url).toBe('https://api.brevo.com/v3/smtp/email')
    expect(request().headers['api-key']).toBe('chiave-di-prova')
    expect(request().body).toEqual({
      sender: { name: 'Azienda', email: 'noreply@mail.azienda.test' },
      to: [{ email: 'info@azienda.test' }],
      replyTo: { email: 'anna@posta.test' },
      subject: 'Oggetto',
      htmlContent: '<p>Ciao</p>',
      textContent: 'Ciao',
      tags: ['contact'],
    })
  })

  it('un rifiuto diventa un errore senza il testo del provider', async () => {
    provider(400, { code: 'invalid_parameter', message: 'anna@posta.test non è valido' })
    const sending = brevoTransport('chiave').send(message, sender, signal())
    await expect(sending).rejects.toMatchObject({ detail: 'http_400' })
    await expect(sending).rejects.not.toThrow(/anna/)
  })
})

describe('redirect del provider', () => {
  it('non si seguono: email e chiave non vanno a un altro indirizzo', async () => {
    // Come fetch: segue il redirect, con le stesse intestazioni, salvo `redirect: 'manual'`
    const fetcher = vi.fn((_url: string, init: RequestInit) =>
      Promise.resolve(
        init.redirect === 'manual'
          ? new Response(null, { status: 307, headers: { Location: 'https://altro.example/' } })
          : Response.json({ messageId: '1' }, { status: 201 }),
      ),
    )
    vi.stubGlobal('fetch', fetcher)
    const sending = brevoTransport('chiave').send(message, sender, signal())
    await expect(sending).rejects.toMatchObject({ detail: 'http_307' })
    expect(fetcher).toHaveBeenCalledOnce()
  })
})

describe('provider di sviluppo', () => {
  it('Mailpit riceve mittente fisso e Reply-To senza nome', async () => {
    const request = provider(200)
    await mailpitTransport('http://127.0.0.1:8025').send(message, sender, signal())
    expect(request().url).toBe('http://127.0.0.1:8025/api/v1/send')
    expect(request().body).toMatchObject({
      From: { Name: 'Azienda', Email: 'noreply@mail.azienda.test' },
      ReplyTo: [{ Email: 'anna@posta.test' }],
    })
  })

  it('console scrive nel terminale senza richieste', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await consoleTransport().send(message, sender, signal())
    expect(warn.mock.calls[0]![0]).toContain('Oggetto: Oggetto')
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('ultima barriera prima dell’invio', () => {
  it.each([
    ['a capo nell’oggetto', { subject: 'Ciao\r\nBcc: x@y.test' }],
    ['a capo nel Reply-To', { replyTo: 'a@b.test\nBcc: x@y.test' }],
    ['più destinatari', { to: 'a@b.test, c@d.test' }],
    ['nome visualizzato', { replyTo: 'Anna <a@b.test>' }],
    ['intestazioni libere', { headers: { Bcc: 'x@y.test' } }],
    ['mittente diverso', { from: 'x@y.test' }],
    ['un tag che non è un codice', { tag: 'contatto\nBcc: x@y.test' }],
  ])('rifiuta: %s', (_case, overrides) => {
    expect(emailMessageSchema.safeParse({ ...message, ...overrides }).success).toBe(false)
  })
})

describe('template', () => {
  const contact = {
    name: 'Anna',
    email: 'anna@posta.test',
    phone: '',
    message: 'Riga 1\nRiga 2',
    marketing: false,
  }
  const emails = (locale: 'it' | 'en') => [
    contactNotificationEmail(locale, {
      contact,
      visitorLanguage: 'it',
      sentAt: '21/12/26, 10:00',
      policyVersion: 1,
    }),
    contactAutoReplyEmail(locale, { companyName: 'Azienda', email: 'info@a.test', phone: '02' }),
    capAlertEmail(locale, { projectName: 'Azienda', cap: 250 }),
    capAlertEmail(locale, { projectName: 'Azienda', cap: 150, priority: 'autoReply' }),
  ]

  it('esistono in entrambe le lingue, con HTML e testo', () => {
    const [italian, english] = [emails('it'), emails('en')]
    italian.forEach((email, index) => {
      expect(email.html).toContain('<html lang="it">')
      expect(english[index]!.html).toContain('<html lang="en">')
      expect(email.subject).not.toBe(english[index]!.subject)
      expect(email.text.length).toBeGreaterThan(50)
    })
    expect(italian[0]!.text).toContain('> Riga 1\n> Riga 2')
  })

  it('fanno sempre l’escape e ammettono solo link http(s)', () => {
    const template = defineEmailTemplate<string>({
      it: (value) => ({
        subject: 'Prova',
        blocks: [
          { type: 'paragraph', text: value },
          { type: 'details', rows: [[value, value]] },
          { type: 'quote', text: value },
          { type: 'link', label: value, url: 'https://azienda.test/?a=1&b="2"' },
        ],
      }),
      en: (value) => ({
        subject: 'Test',
        blocks: [{ type: 'link', label: 'x', url: value }],
      }),
    })
    const { html } = template('it', '<script>alert(1)</script>')
    expect(html).not.toContain('<script')
    expect(html).toContain('href="https://azienda.test/?a=1&amp;b=&quot;2&quot;"')
    expect(() => template('en', 'javascript:alert(1)')).toThrow()
  })
})
