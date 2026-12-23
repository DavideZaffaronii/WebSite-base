import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { ProjectEnv } from '../../../scripts/lib/project-env.ts'
import { readWranglerConfigs } from '../../../scripts/lib/read-wrangler.ts'
import { findWranglerProblems } from '../../../scripts/lib/wrangler-config.ts'
import { readGzipSize } from '../../../scripts/lib/worker-size.ts'
import type { LimitsInput } from '../../../shared/site/limits-schema.ts'
import { limits } from '../../../site/limits.ts'
import { projectEnv, publicVars } from '../../../site/env.ts'
import { site } from '../../../site/site.ts'

const configs = readWranglerConfigs()
type Configs = typeof configs

/** Applica una modifica a una copia della configurazione vera e restituisce i problemi trovati. */
function problemsAfter(
  change: (configs: Configs) => void,
  siteChanges = {},
  projectLimits: LimitsInput = limits,
  declaredVars: string[] = publicVars,
  declaredEnv: ProjectEnv = projectEnv,
) {
  const copy = structuredClone(configs)
  change(copy)
  const project = {
    site: { ...site, ...siteChanges },
    limits: projectLimits,
    publicVars: declaredVars,
    projectEnv: declaredEnv,
  }
  return findWranglerProblems(copy, project).join('\n')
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
      all.production!.vars.TEST_BREVO_URL = 'http://127.0.0.1:1'
    })
    expect(problems).toContain('production → vars.BREVO_API_KEY sembra un segreto')
    expect(problems).toContain('preview → vars.TEST_HOOKS')
    expect(problems).toContain('production → vars.TEST_BREVO_URL')
  })

  it('accetta una variabile pubblica con un nome da segreto solo se è dichiarata', () => {
    const addKeyId = (all: Configs) => {
      all.production!.vars.PROVA_KEY_ID = 'ABC123'
    }
    expect(problemsAfter(addKeyId)).toContain('vars.PROVA_KEY_ID sembra un segreto')
    expect(problemsAfter(addKeyId, {}, limits, [...publicVars, 'PROVA_KEY_ID'])).toBe('')
    // Dichiarare pubblico un segreto vero è un errore
    expect(problemsAfter(() => undefined, {}, limits, [...publicVars, 'LOG_HMAC_KEY'])).toContain(
      'LOG_HMAC_KEY è in secrets.required',
    )
  })

  it('segnala una variabile obbligatoria di site/env.ts che un ambiente non dichiara', () => {
    const declared = { ...projectEnv, PROVA_SECRET: z.string(), PROVA_NOTA: z.string().optional() }
    const problems = (change: (configs: Configs) => void) =>
      problemsAfter(change, {}, limits, publicVars, declared)
    const require = (config: Configs[string] | undefined) =>
      config!.secrets!.required!.push('PROVA_SECRET')

    // Senza, Wrangler ignora il valore in .dev.vars e in produzione gli endpoint rispondono 503
    const missing = problems((all) => require(all.production))
    expect(missing).toContain('primo livello (locale) → manca PROVA_SECRET')
    expect(missing).toContain('preview → manca PROVA_SECRET')
    expect(missing).not.toContain('production →')
    expect(missing).not.toContain('PROVA_NOTA')
    expect(problems((all) => Object.values(all).forEach(require))).toBe('')
    // Se non è un segreto può stare in `vars`
    expect(
      problemsAfter(
        (all) => Object.values(all).forEach(({ vars }) => (vars.PROVA_NOTA = 'x')),
        {},
        limits,
        publicVars,
        { ...projectEnv, PROVA_NOTA: z.string() },
      ),
    ).toBe('')
  })

  it('segnala un limite di raffiche proprio di un endpoint che manca in un ambiente', () => {
    // Nomi che un progetto non usa: con quelli consigliati in docs/ANTI-ABUSO.md il limite potrebbe
    // esserci già in ogni ambiente, e qui non mancherebbe più nulla
    const endpoint = {
      contentTypes: ['application/json' as const],
      maxBodyBytes: 1024,
      burstBinding: 'PROVA_LIMITER',
    }
    const request = { ...limits.request, endpoints: { '/api/prova-raffiche': endpoint } }
    const problems = problemsAfter(
      (all) => {
        const limiter = { name: 'PROVA_LIMITER', simple: { limit: 200, period: 60 as const } }
        all.production!.ratelimits.push({ ...limiter, namespace_id: 'prova-raffiche' })
      },
      {},
      { ...limits, request },
    )
    expect(problems).toContain('preview → manca ratelimits.PROVA_LIMITER')
    expect(problems).not.toContain('production →')
  })

  it('un limite sulle letture deve esserci in ogni ambiente, con gli stessi valori', () => {
    const readBurst = { binding: 'PROVA_LETTURE', limit: 100, periodSeconds: 60 as const }
    const endpoint = { contentTypes: ['application/json' as const], maxBodyBytes: 1024, readBurst }
    const request = { ...limits.request, endpoints: { '/api/prova-letture/**': endpoint } }
    const after = (values: Record<string, number>) =>
      problemsAfter(
        (all) => {
          for (const [env, limit] of Object.entries(values)) {
            const simple = { limit, period: 60 as const }
            const namespace_id = `prova-letture-${env}`
            all[env]!.ratelimits.push({ name: 'PROVA_LETTURE', simple, namespace_id })
          }
        },
        {},
        { ...limits, request },
      )
    expect(after({ '': 100, production: 100, preview: 100 })).toBe('')
    const problems = after({ '': 100, production: 20 })
    expect(problems).toContain('production → ratelimits.PROVA_LETTURE deve esistere')
    expect(problems).toContain('preview → ratelimits.PROVA_LETTURE deve esistere')
    expect(problems).not.toContain('locale')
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
    const { r2_buckets, ratelimits } = configs.production!
    expect(problems).toContain(r2_buckets[0]!.bucket_name)
    expect(problems).toContain(ratelimits[0]!.namespace_id)
  })

  it('segnala i namespace_id della base rimasti in un progetto che ha cambiato nome', () => {
    const problems = (workerName: string, env: string, namespace_id: string) =>
      problemsAfter(
        (all) => {
          all[env]!.ratelimits.push({
            name: 'PROVA_LIMITE',
            namespace_id,
            simple: { limit: 1, period: 60 },
          })
        },
        { workerName },
      )
    const message = (env: string, id: string) =>
      `${env} → ratelimits.PROVA_LIMITE ha ancora il namespace_id della base (${id})`

    for (const id of ['1000', '1001', '1002']) {
      expect(problems('nuovo-nome', 'production', id)).toContain(message('production', id))
      expect(problems('nuovo-nome', 'preview', id)).toContain(message('preview', id))
      // Nella base quei numeri sono i suoi, e il blocco locale non arriva mai sull'account
      expect(problems('web-base', 'production', id)).not.toContain('namespace_id della base')
      expect(problems('nuovo-nome', '', id)).not.toContain('(locale) → ratelimits.PROVA_LIMITE')
    }
    expect(problems('nuovo-nome', 'production', '481516234')).not.toContain(
      'ratelimits.PROVA_LIMITE',
    )
  })
})

it('legge la dimensione compressa dall’output di Wrangler', () => {
  expect(readGzipSize('Total Upload: 794.79 KiB / gzip: 219.35 KiB')).toBe(219.35)
  expect(readGzipSize('')).toBeNull()
})
