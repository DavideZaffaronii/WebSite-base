import { describe, expect, it } from 'vitest'
import { EnvError, parseRuntimeEnv } from '../../../server/utils/env.ts'

const SECRETS = { ALTCHA_HMAC_KEY: 'a'.repeat(44), LOG_HMAC_KEY: 'b'.repeat(44) }
const development = { APP_ENV: 'development', EMAIL_PROVIDER: 'mailpit', ...SECRETS }
const production = {
  APP_ENV: 'production',
  EMAIL_PROVIDER: 'brevo',
  BREVO_API_KEY: 'c'.repeat(40),
  ...SECRETS,
}

/** Nomi delle variabili rifiutate, vuoto se la configurazione è valida. */
function rejected(env: Record<string, unknown>): string[] {
  try {
    parseRuntimeEnv(env)
    return []
  } catch (error) {
    if (error instanceof EnvError) return error.variables
    throw error
  }
}

describe('variabili d’ambiente', () => {
  it('accetta le configurazioni complete', () => {
    expect(rejected(development)).toEqual([])
    expect(rejected(production)).toEqual([])
    expect(rejected({ ...production, APP_ENV: 'preview' })).toEqual([])
    expect(rejected({ ...development, EMAIL_PROVIDER: 'console' })).toEqual([])
  })

  it('indica quale variabile manca, mai il valore', () => {
    const weak = 'valore-segreto-corto'
    try {
      parseRuntimeEnv({ ...production, ALTCHA_HMAC_KEY: weak, LOG_HMAC_KEY: undefined })
      expect.unreachable()
    } catch (error) {
      expect(String(error)).toContain('ALTCHA_HMAC_KEY, LOG_HMAC_KEY')
      expect(JSON.stringify(error) + String(error)).not.toContain(weak)
    }
  })

  it('richiede la chiave di Brevo solo quando il provider è Brevo', () => {
    expect(rejected({ ...production, BREVO_API_KEY: '' })).toEqual(['BREVO_API_KEY'])
    expect(rejected({ ...development, BREVO_API_KEY: undefined })).toEqual([])
  })

  it('rifiuta chiavi uguali per scopi diversi', () => {
    expect(rejected({ ...development, LOG_HMAC_KEY: SECRETS.ALTCHA_HMAC_KEY })).toEqual([
      'LOG_HMAC_KEY',
    ])
  })

  describe.each(['production', 'preview', undefined, 'sconosciuto'])(
    'con APP_ENV %s',
    (APP_ENV) => {
      const env = { ...production, APP_ENV }

      it('rifiuta gli agganci di test e i provider locali', () => {
        expect(rejected({ ...env, TEST_HOOKS: 'true' })).toEqual(['TEST_HOOKS'])
        expect(rejected({ ...env, TEST_DOH_URL: 'http://127.0.0.1:1' })).toEqual(['TEST_DOH_URL'])
        expect(rejected({ ...env, TEST_BREVO_URL: 'http://127.0.0.1:1' })).toEqual([
          'TEST_BREVO_URL',
        ])
        // Anche quelle di un progetto, che la base non conosce
        expect(rejected({ ...env, TEST_ALTRO_URL: 'http://127.0.0.1:1' })).toEqual([
          'TEST_ALTRO_URL',
        ])
        expect(rejected({ ...env, EMAIL_PROVIDER: 'mailpit' })).toEqual(['EMAIL_PROVIDER'])
        expect(rejected({ ...env, EMAIL_PROVIDER: 'console' })).toEqual(['EMAIL_PROVIDER'])
      })
    },
  )

  it('i finti servizi possono essere solo su questo computer', () => {
    const hooks = { ...development, TEST_HOOKS: 'true' }
    expect(rejected({ ...hooks, TEST_DOH_URL: 'http://127.0.0.1:8790' })).toEqual([])
    expect(rejected({ ...hooks, TEST_DOH_URL: 'https://evil.example' })).toEqual(['TEST_DOH_URL'])
    expect(rejected({ ...development, MAILPIT_URL: 'http://evil.example:80' })).toEqual([
      'MAILPIT_URL',
    ])
  })
})
