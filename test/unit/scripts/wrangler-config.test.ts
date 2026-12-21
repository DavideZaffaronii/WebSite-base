import { describe, expect, it } from 'vitest'
import { readWranglerConfigs } from '../../../scripts/lib/read-wrangler.ts'
import { findWranglerProblems } from '../../../scripts/lib/wrangler-config.ts'
import { readGzipSize } from '../../../scripts/lib/worker-size.ts'
import { limits } from '../../../site/limits.ts'
import { site } from '../../../site/site.ts'

const configs = readWranglerConfigs()
type Configs = typeof configs

/** Applica una modifica a una copia della configurazione vera e restituisce i problemi trovati. */
function problemsAfter(change: (configs: Configs) => void, siteChanges = {}) {
  const copy = structuredClone(configs)
  change(copy)
  return findWranglerProblems(copy, { site: { ...site, ...siteChanges }, limits }).join('\n')
}

describe('coerenza tra wrangler.jsonc e site/', () => {
  it('la configurazione della repo è coerente', () => {
    expect(problemsAfter(() => undefined)).toBe('')
  })

  it('segnala nomi dei Worker diversi da site/site.ts', () => {
    const problems = problemsAfter(() => undefined, { workerName: 'nuovo-nome' })
    expect(problems).toContain('"nuovo-nome-local"')
    expect(problems).toContain('"nuovo-nome"')
    expect(problems).toContain('"nuovo-nome-preview"')
  })

  it('segnala un dominio non allineato o condiviso con l’anteprima', () => {
    expect(problemsAfter(() => undefined, { domain: 'www.nuovo.example' })).toContain(
      'www.nuovo.example',
    )
    const shared = problemsAfter((all) => {
      all.preview!.routes = [{ pattern: site.domain, custom_domain: true }]
    })
    expect(shared).toContain('preview → routes contiene il dominio di produzione')
    expect(problemsAfter(() => undefined, { previewDomain: 'dev.sito.example' })).toContain(
      'dev.sito.example',
    )
  })

  it('segnala segreti e interruttori di test nelle variabili pubbliche', () => {
    const problems = problemsAfter((all) => {
      all.production!.vars.BREVO_API_KEY = 'x'
      all.preview!.vars.TEST_HOOKS = 'true'
    })
    expect(problems).toContain('production → vars.BREVO_API_KEY sembra un segreto')
    expect(problems).toContain('preview → vars.TEST_HOOKS')
  })

  it('segnala ciò che manca o non coincide in un ambiente', () => {
    const problems = problemsAfter((all) => {
      const production = all.production!
      production.vars.APP_ENV = 'development'
      production.secrets = { required: ['ALTCHA_HMAC_KEY'] }
      production.ratelimits[0]!.simple.limit = 999
      production.durable_objects.bindings = []
      production.r2_buckets = []
      production.observability = { logs: { invocation_logs: true } }
    })
    for (const expected of [
      'vars.APP_ENV deve essere "production"',
      'non contiene LOG_HMAC_KEY',
      'non contiene BREVO_API_KEY',
      'BURST_LIMITER',
      'LIMITER',
      'MEDIA',
      'invocation_logs',
    ]) {
      expect(problems).toContain(expected)
    }
  })

  it('segnala bucket e contatori condivisi tra ambienti', () => {
    const problems = problemsAfter((all) => {
      all.preview!.r2_buckets = structuredClone(all.production!.r2_buckets)
      all.preview!.ratelimits = structuredClone(all.production!.ratelimits)
    })
    expect(problems).toContain('web-base-media')
    expect(problems).toContain('1001')
  })
})

it('legge la dimensione compressa dall’output di Wrangler', () => {
  expect(readGzipSize('Total Upload: 794.79 KiB / gzip: 219.35 KiB')).toBe(219.35)
  expect(readGzipSize('')).toBeNull()
})
