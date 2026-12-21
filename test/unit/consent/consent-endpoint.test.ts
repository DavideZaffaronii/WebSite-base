import { describe, expect, it, vi } from 'vitest'
import { CONSENT_DAYS } from '../../../shared/site/cookies.ts'
import { site } from '../../helpers/site-server.ts'
import { createTestEnv, serve } from '../../helpers/worker.ts'

vi.mock('#site-server', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../helpers/site-server.ts')>()
  const analytics = { ...original.cookies[0]!, name: '_stats', category: 'analytics' as const }
  return { ...original, cookies: [...original.cookies, analytics] }
})
vi.spyOn(console, 'warn').mockImplementation(() => undefined)
const { default: handler } = await import('../../../server/api/consent.post.ts')

const DAY = 86_400_000
const record = (overrides: object = {}) => ({
  categories: ['necessary', 'analytics'],
  revision: site.policyVersion,
  data: null,
  consentTimestamp: '2026-12-21T10:00:00.000Z',
  consentId: 'b2f0c3de-7d5b-4a43-9f0e-0d8f8a3f1c55',
  services: { necessary: [], analytics: [] },
  languageCode: 'it',
  lastConsentTimestamp: '2026-12-21T10:00:00.000Z',
  expirationTime: Date.now() + CONSENT_DAYS * DAY,
  ...overrides,
})

const post = (body: unknown, env = createTestEnv()) => serve(handler, env).post({ body })

describe('POST /api/consent', () => {
  it('reimposta il cookie con gli stessi attributi della libreria', async () => {
    const sent = record()
    const { status, headers, body } = await post(sent)
    expect([status, body]).toEqual([200, { ok: true }])
    const [cookie, ...attributes] = headers.getSetCookie()[0]!.split('; ')
    const [name, value] = cookie!.split('=')
    expect(name).toBe('cc_cookie')
    expect(JSON.parse(decodeURIComponent(value!))).toEqual(sent)
    const expires = `Expires=${new Date(sent.expirationTime).toUTCString()}`
    expect(attributes.sort()).toEqual([expires, 'Path=/', 'SameSite=Lax'])
  })

  it('fuori dal locale aggiunge Secure', async () => {
    const env = createTestEnv({
      APP_ENV: 'production',
      EMAIL_PROVIDER: 'brevo',
      BREVO_API_KEY: 'x',
      TEST_HOOKS: undefined,
    })
    const { headers } = await post(record(), env)
    expect(headers.getSetCookie()[0]).toContain('; Secure')
  })

  it.each([
    ['campo in più', { extra: 'valore' }],
    ['categoria inventata', { categories: ['necessary', 'altro'] }],
    ['categoria senza cookie nel registro', { categories: ['necessary', 'marketing'] }],
    ['tecnici rifiutati', { categories: ['analytics'] }],
    ['versione diversa', { revision: site.policyVersion + 1 }],
    ['testo libero nei servizi', { services: { analytics: ['<script>'] } }],
    ['identificativo non casuale', { consentId: 'mario@azienda.it' }],
    ['durata oltre i 6 mesi', { expirationTime: Date.now() + 400 * DAY }],
    ['già scaduto', { expirationTime: Date.now() - DAY }],
    ['dati aggiuntivi', { data: 'x' }],
  ])('rifiuta: %s', async (_case, overrides) => {
    const { status, headers, body } = await post(record(overrides))
    expect([status, body]).toEqual([400, { error: 'invalid' }])
    expect(headers.getSetCookie()).toEqual([])
  })
})
