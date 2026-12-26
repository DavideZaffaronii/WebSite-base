import { spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { listEnvironments, readWranglerConfigs } from '../../../scripts/lib/read-wrangler.ts'
import {
  BASE_VALUES,
  BASE_WORKER_NAME,
  findPublishedLeftovers,
} from '../../../scripts/lib/template-values.ts'
import { findPublishedPlaceholders } from '../../../modules/site/placeholders.ts'
import { site } from '../../../site/site.ts'
import { EXAMPLE_TEMPLATE } from '../../fixtures/site-example/template.ts'
import { FIXTURE_PLACEHOLDERS } from '../../fixtures/site-variant/names.ts'

/** Esegue il vero `nuxt build`, in cartelle separate per non toccare quelle normali. */
function build(extraEnv: Record<string, string>) {
  const env: Record<string, string | undefined> = {
    ...process.env,
    BUILD_VARIANT: 'blocked',
    // Dati di esempio fissi: site/ in un progetto vero è già completo
    SITE_DIR: 'test/fixtures/site-example',
  }
  delete env.ALLOW_EXAMPLE_DATA
  // Variabili di Vitest: farebbero credere a Nuxt di essere in un test
  delete env.VITEST
  delete env.TEST
  Object.assign(env, { NODE_ENV: 'production', ...extraEnv })
  return spawnSync(process.execPath, ['node_modules/nuxt/bin/nuxt.mjs', 'build'], {
    env,
    encoding: 'utf8',
  })
}

describe('yarn build senza ALLOW_EXAMPLE_DATA', () => {
  it.each([
    ['di norma', {}],
    ['anche con TEST=1, che per Nuxt significa "test"', { TEST: '1' }],
  ])('fallisce con un messaggio chiaro e non produce output: %s', (_, env) => {
    const result = build(env)
    const output = result.stdout + result.stderr
    rmSync('.nuxt-blocked', { recursive: true, force: true })

    expect(result.status).not.toBe(0)
    expect(output).toContain('Build bloccato')
    expect(output).toContain('dati di esempio')
    expect(output).toContain('/it/prova-privacy (privacy)')
    // `yarn deploy` esegue il build e non `yarn lint`: i valori di un template devono fermare anche lui, in
    // ogni ambiente. Quali sono lo dice wrangler.jsonc: un progetto può averne altri, o togliere l'anteprima
    const environments = listEnvironments()
    expect(environments).toContain('production')
    for (const env of environments) {
      expect(output).toMatch(
        new RegExp(
          `${env} → ratelimits\\.\\w+ ha ancora il namespace_id del template "${EXAMPLE_TEMPLATE}"`,
        ),
      )
    }
    expect(existsSync('.output-blocked')).toBe(false)
  })
})

describe('yarn build in un progetto che non dichiara un template', () => {
  it('si ferma sui valori della base rimasti in wrangler.jsonc, come yarn lint', () => {
    // Quali restano lo dice il file vero: nella base ci sono tutti, un progetto li ha già cambiati
    const found = findPublishedLeftovers(readWranglerConfigs(), 'mio-progetto', [])
    if (site.workerName === BASE_WORKER_NAME) {
      for (const [key, values] of Object.entries(BASE_VALUES)) {
        const published = values.filter((value) => !/-local$|^1000$/.test(value))
        for (const value of published) {
          expect(found).toContainEqual(expect.stringContaining(`${key} della base (${value})`))
        }
      }
    }
    const result = build({ FIXTURE_WORKER_NAME: 'mio-progetto' })
    const output = result.stdout + result.stderr
    rmSync('.nuxt-blocked', { recursive: true, force: true })

    expect(result.status).not.toBe(0)
    expect(output).toContain('Build bloccato')
    for (const problem of found) expect(output).toContain(`wrangler.jsonc: ${problem}`)
    expect(existsSync('.output-blocked')).toBe(false)
  })
})

describe('yarn build con una pagina dall’indirizzo da codificare', () => {
  it('si ferma anche con ALLOW_EXAMPLE_DATA, e dice quale pagina e perché', () => {
    // La pagina la aggiunge test/fixtures/site-example/module.ts, solo quando glielo si chiede
    const result = build({ ALLOW_EXAMPLE_DATA: 'true', FIXTURE_EXTRA_PAGE: '/caffè' })
    const output = result.stdout + result.stderr
    rmSync('.nuxt-blocked', { recursive: true, force: true })

    expect(result.status).not.toBe(0)
    expect(output).toMatch(/Build bloccato, indirizzi di pagina non ammessi:.*\/caffè/s)
    expect(output).toContain('sitemap')
    expect(existsSync('.output-blocked')).toBe(false)
  })
})

describe('yarn build con la CSP di una route', () => {
  it('si ferma anche con ALLOW_EXAMPLE_DATA se quella CSP lascia passare codice di altri', () => {
    // Come se nuxt.config.ts o un modulo avessero una riga in `routeRules`
    const csp = "default-src 'self'; script-src 'self' https://*.example.com; base-uri 'self'"
    const result = build({ ALLOW_EXAMPLE_DATA: 'true', FIXTURE_ROUTE_CSP: csp })
    const output = result.stdout + result.stderr
    rmSync('.nuxt-blocked', { recursive: true, force: true })

    expect(result.status).not.toBe(0)
    expect(output).toContain('Configurazione del progetto non valida')
    expect(output).toContain(
      'routeRules "/it/prova-csp" → Content-Security-Policy → script-src: https://*.example.com',
    )
    expect(existsSync('.output-blocked')).toBe(false)
  })

  it('si ferma se la regola arriva a una pagina di Nuxt, dove quella CSP non può funzionare', () => {
    // Una CSP senza difetti, su un indirizzo tradotto da @nuxtjs/i18n: l'errore è solo dove è messa
    const csp = "default-src 'self'; object-src 'none'; base-uri 'self'"
    const result = build({
      ALLOW_EXAMPLE_DATA: 'true',
      FIXTURE_ROUTE_CSP: csp,
      FIXTURE_ROUTE_CSP_PATH: '/en/contact',
    })
    const output = result.stdout + result.stderr
    rmSync('.nuxt-blocked', { recursive: true, force: true })

    expect(result.status).not.toBe(0)
    expect(output).toContain('Configurazione del progetto non valida')
    expect(output).toContain(
      'routeRules "/en/contact" → Content-Security-Policy: questa regola arriva a una pagina di ' +
        'Nuxt (/en/contact)',
    )
    expect(output).toContain('site/security.ts')
    expect(existsSync('.output-blocked')).toBe(false)
  })
})

describe('yarn build con un segnaposto dei testi legali', () => {
  it('lo trova nel risultato, in una pagina statica e in una resa dal Worker, e avvisa', () => {
    // Fino in fondo: i segnaposto si cercano in ciò che il build ha scritto. Con la configurazione
    // alternativa degli e2e, l'unica con cui un build completo riesce in ogni progetto: quella fissa di
    // esempio non ha i dati che le pagine di un progetto chiedono. Senza ALLOW_EXAMPLE_DATA una
    // configurazione di prova si ferma prima, per `SITE_DIR`: che allora il build si fermi e cancelli il
    // risultato lo prova test/unit/site/placeholders.test.ts, sulla stessa funzione
    const result = build({
      ALLOW_EXAMPLE_DATA: 'true',
      MEDIA_LOCAL: 'true',
      SITE_DIR: 'test/fixtures/site-variant',
      FIXTURE_PLACEHOLDERS: '1',
    })
    const output = result.stdout + result.stderr
    const found = existsSync('.output-blocked') ? findPublishedPlaceholders('.output-blocked') : []
    rmSync('.nuxt-blocked', { recursive: true, force: true })
    rmSync('.output-blocked', { recursive: true, force: true })

    expect(result.status, output.slice(-2000)).toBe(0)
    expect(output).toContain('nel sito ci sono ancora segnaposto dei testi legali')
    expect(output).toContain('[DA COMPLETARE: statica] in ')
    expect(output).toContain('[DA VERIFICARE: worker] in ')
    const filesOf = (text: string) => found.find((item) => item.text === text)?.files ?? []
    // Il file della pagina prerenderizzata, e il pacchetto del Worker che crea l'altra. In un progetto che
    // prerenderizza tutte le pagine anche la seconda è un file: il suo testo resta comunque nel Worker
    expect(filesOf('[DA COMPLETARE: statica]')).toContain(
      `public/it/${FIXTURE_PLACEHOLDERS.static}.html`,
    )
    expect(
      filesOf('[DA VERIFICARE: worker]').filter((file) => file.startsWith('server/')),
    ).not.toEqual([])
  })
})
