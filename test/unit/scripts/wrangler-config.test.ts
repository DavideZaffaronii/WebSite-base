import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { ProjectEnv } from '../../../scripts/lib/project-env.ts'
import { readWranglerConfigs } from '../../../scripts/lib/read-wrangler.ts'
import {
  BASE_VALUES,
  BASE_WORKER_NAME,
  findOutdatedExamples,
} from '../../../scripts/lib/template-values.ts'
import { findWranglerProblems } from '../../../scripts/lib/wrangler-config.ts'
import { readGzipSize } from '../../../scripts/lib/worker-size.ts'
import type { LimitsInput } from '../../../shared/site/limits-schema.ts'
import { templatesSchema, type Templates } from '../../../shared/site/template-schema.ts'
import * as ownEnv from '../../../site/env.ts'
import { limits as ownLimits } from '../../../site/limits.ts'
import { site as ownSite } from '../../../site/site.ts'
import { templates } from '../../../site/template.ts'
import { exampleConfig } from '../../helpers/site-config.ts'

/**
 * Configurazione fissa: quella vera cambia in ogni progetto, che può avere altri contatori, risorse,
 * ambienti e variabili, o nessuna anteprima. Con quella vera c'è una prova sola, che sia coerente.
 */
const configs = readWranglerConfigs('test/fixtures/site-example/wrangler.jsonc')
type Configs = typeof configs
const site = {
  ...exampleConfig.site,
  workerName: 'progetto-di-prova',
  domain: 'www.prova.example',
}
// In test/fixtures/ i limiti comprendono gli endpoint del progetto, che possono volere altri contatori
const limits: LimitsInput = {
  ...exampleConfig.limits,
  request: { ...exampleConfig.limits.request, endpoints: {} },
}
const publicVars: string[] = []
const projectEnv: ProjectEnv = {}

/** Applica una modifica a una copia della configurazione fissa e restituisce i problemi trovati. */
function problemsAfter(
  change: (configs: Configs) => void,
  siteChanges = {},
  projectLimits: LimitsInput = limits,
  declaredVars: string[] = publicVars,
  declaredEnv: ProjectEnv = projectEnv,
  declaredTemplates: Templates = [],
  company?: { isExample: boolean },
) {
  const copy = structuredClone(configs)
  change(copy)
  const project = {
    site: { ...site, ...siteChanges },
    limits: projectLimits,
    publicVars: declaredVars,
    projectEnv: declaredEnv,
    templates: declaredTemplates,
    company,
  }
  return findWranglerProblems(copy, project).join('\n')
}

describe('coerenza tra wrangler.jsonc e site/', () => {
  it('la configurazione della repo è coerente', () => {
    const own = { site: ownSite, limits: ownLimits, ...ownEnv, templates }
    expect(findWranglerProblems(readWranglerConfigs(), own)).toEqual([])
  })

  it('quella fissa dei test anche: ogni problema trovato qui sotto viene dalla modifica provata', () => {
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
        all.production!.ratelimits.push({ ...limiter, namespace_id: '577215664' })
      },
      {},
      { ...limits, request },
    )
    expect(problems).toContain('preview → manca ratelimits.PROVA_LIMITER')
    expect(problems).not.toContain('production →')
  })

  it('anche il binding della regola predefinita deve esserci in ogni ambiente', () => {
    // Senza, ogni scrittura su un percorso che non ha una regola sua risponderebbe 503
    const defaults = { ...limits.request.defaults, burstBinding: 'PROVA_LIMITER' }
    const problems = (...envs: string[]) =>
      problemsAfter(
        (all) => {
          for (const env of envs) {
            const simple = { limit: 200, period: 60 as const }
            const namespace_id = `57721566${env.length}`
            all[env]!.ratelimits.push({ name: 'PROVA_LIMITER', simple, namespace_id })
          }
        },
        {},
        { ...limits, request: { ...limits.request, defaults } },
      )
    expect(problems('', 'production').split('\n')).toEqual([
      'preview → manca ratelimits.PROVA_LIMITER, usato in site/limits.ts',
    ])
    expect(problems('', 'production', 'preview')).toBe('')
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
            const namespace_id = `57721566${env.length}`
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

  it('il limite di un gruppo di pagine deve esserci in ogni ambiente, con gli stessi valori', () => {
    const readBurst = { binding: 'PROVA_PAGINE', limit: 60, periodSeconds: 60 as const }
    const pages = { area: { paths: ['/area', '/area/**'], readBurst } }
    const after = (values: Record<string, number>) =>
      problemsAfter(
        (all) => {
          for (const [env, limit] of Object.entries(values)) {
            const simple = { limit, period: 60 as const }
            const namespace_id = `16180339${env.length}`
            all[env]!.ratelimits.push({ name: 'PROVA_PAGINE', simple, namespace_id })
          }
        },
        {},
        { ...limits, request: { ...limits.request, pages } },
      )
    expect(after({ '': 60, production: 60, preview: 60 })).toBe('')
    const message = (env: string) =>
      `${env} → ratelimits.PROVA_PAGINE deve esistere e coincidere con readBurst di pages.area in site/limits.ts (60 ogni 60 secondi)`
    expect(after({ '': 60, production: 20 }).split('\n')).toEqual([
      message('production'),
      message('preview'),
    ])
  })

  describe('un binding di ratelimits che nessuna regola usa', () => {
    const NAME = 'PROVA_LIMITER'
    const rule = { contentTypes: ['application/json' as const], maxBodyBytes: 1024 }
    const simple = { limit: 200, period: 60 as const }
    /** Il binding c'è negli ambienti indicati; le regole sono quelle passate */
    const problems = (
      request: Partial<LimitsInput['request']> = {},
      envs = ['', 'production', 'preview'],
    ) =>
      problemsAfter(
        (all) => {
          for (const env of envs) {
            const namespace_id = `57721566${env.length}`
            all[env]!.ratelimits.push({ name: NAME, simple, namespace_id })
          }
        },
        {},
        { ...limits, request: { ...limits.request, ...request } },
      )
    const message = (env: string) =>
      `${env} → il binding ${NAME} di ratelimits non è usato in site/limits.ts: toglilo da ogni ambiente, oppure dichiara la regola che lo usa (burstBinding o readBurst)`

    it('è segnalato in ogni ambiente, anche in quello locale', () => {
      expect(problems().split('\n')).toEqual(
        ['primo livello (locale)', 'production', 'preview'].map(message),
      )
      expect(problems({}, ['preview'])).toBe(message('preview'))
      // Una regola che non nomina un binding usa BURST_LIMITER, non quello rimasto
      expect(problems({ endpoints: { '/api/prova': rule } }, ['preview'])).toBe(message('preview'))
    })

    it.each<[string, Partial<LimitsInput['request']>]>([
      ['la regola predefinita', { defaults: { ...rule, burstBinding: NAME } }],
      ['una regola', { endpoints: { '/api/prova': { ...rule, burstBinding: NAME } } }],
      [
        'le letture di una regola',
        {
          endpoints: {
            '/api/altro': rule,
            '/api/prova/**': {
              ...rule,
              readBurst: { binding: NAME, limit: simple.limit, periodSeconds: simple.period },
            },
          },
        },
      ],
      [
        'un gruppo di pagine',
        {
          pages: {
            area: {
              paths: ['/area/**'],
              readBurst: { binding: NAME, limit: simple.limit, periodSeconds: simple.period },
            },
          },
        },
      ],
    ])('non è segnalato se lo usa %s', (_, request) => {
      expect(problems(request)).toBe('')
    })

    it('BURST_LIMITER serve sempre, anche se ogni regola ne indica un altro', () => {
      const own = { ...rule, burstBinding: NAME }
      expect(problems({ defaults: own, endpoints: { '/api/prova': own } })).toBe('')
    })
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

  it('segnala il bucket delle immagini fuori dalla UE', () => {
    const problems = problemsAfter((all) => {
      for (const bucket of all.production!.r2_buckets) {
        delete (bucket as { jurisdiction?: string }).jurisdiction
      }
    })
    expect(problems).toContain('MEDIA deve esistere con "jurisdiction": "eu"')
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

  it('due numeri uguali scritti in modo diverso sono lo stesso contatore', () => {
    const problems = problemsAfter((all) => {
      all.production!.ratelimits[0]!.namespace_id = '271828182'
      all.preview!.ratelimits[0]!.namespace_id = '0271828182'
    })
    expect(problems).toContain('valori condivisi tra ambienti diversi')
    expect(problems).toContain('271828182')
  })

  describe('un namespace_id che non è scritto in sole cifre', () => {
    const written = (env: string, namespace_id: string, workerName?: string) =>
      problemsAfter(
        (all) => {
          all[env] ??= structuredClone(all.preview!)
          all[env].ratelimits[0]!.namespace_id = namespace_id
        },
        workerName ? { workerName } : {},
      )
    const message = (env: string, namespace_id: string) =>
      `${env} → ratelimits.BURST_LIMITER ha un namespace_id che non è un numero intero positivo scritto con sole cifre (${JSON.stringify(namespace_id)}): niente zeri iniziali, segni, spazi o altre notazioni (docs/DEPLOY.md, passo 2)`

    // Wrangler le accetta tutte così come sono, e come le legga Cloudflare non è documentato
    it.each([
      ...['1e3', '0x3E9', '04815', ' 4815', '4815 ', '+4815', '4815.0', '-5', '0', '', 'abc'],
      ...['4_815', '٤٨١٥', '４８１５', '4815\n'],
    ])('%j è rifiutato in produzione e in anteprima', (namespace_id) => {
      for (const env of ['production', 'preview']) {
        expect(written(env, namespace_id).split('\n')).toEqual([message(env, namespace_id)])
      }
    })

    it.each(['1', '481516234', '9007199254740993'])('%j è ammesso', (namespace_id) => {
      expect(written('production', namespace_id)).toBe('')
    })

    it('vale anche nella base e in un ambiente aggiunto dal progetto, non nel blocco locale', () => {
      // Nella base 1001 è il suo numero: resta da dire solo come è scritto
      expect(written('production', '01001', BASE_WORKER_NAME)).toContain(
        message('production', '01001'),
      )
      expect(written('collaudo', '0x3E9')).toContain(message('collaudo', '0x3E9'))
      // Il primo livello non arriva mai sull'account
      expect(written('', '0x3E9')).toBe('')
    })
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
    // Lo stesso numero scritto in un altro modo
    const rewritten = problems('nuovo-nome', 'production', '01001')
    expect(rewritten).toContain(
      'production → ratelimits.PROVA_LIMITE ha ancora il namespace_id della base ("01001", cioè 1001)',
    )
    // Quella riga dice già come è scritto: una seconda sul formato ripeterebbe lo stesso errore
    expect(rewritten).not.toContain('PROVA_LIMITE ha un namespace_id che non è')
  })
})

describe('valori di esempio della base rimasti in un progetto', () => {
  const set = {
    name: (config: Configs[string], value: string) => (config.name = value),
    bucket_name: (config: Configs[string], value: string) =>
      (config.r2_buckets[0]!.bucket_name = value),
  }
  const places = { bucket_name: 'r2_buckets.MEDIA' }
  const problems = (key: keyof typeof set, env: string, value: string, workerName?: string) =>
    problemsAfter((all) => set[key](all[env]!, value), workerName ? { workerName } : {})

  // Due siti sullo stesso bucket si cancellano le immagini a vicenda con `yarn media:sync --prune`
  it.each(['web-base-media', 'web-base-media-preview', 'web-base-media-local'])(
    'bucket_name "%s" è rifiutato in ogni ambiente che si pubblica',
    (value) => {
      const key = 'bucket_name'
      const message = (env: string) =>
        `${env} → ${places[key]} ha ancora il ${key} della base (${value}): `
      for (const env of ['production', 'preview']) {
        expect(problems(key, env, value)).toContain(message(env))
        expect(problems(key, env, value, 'web-base')).not.toContain('della base')
      }
      // Il blocco locale non arriva mai sull'account
      expect(problems(key, '', value)).not.toContain('della base')
    },
  )

  describe('il nome del Worker', () => {
    const BASE_NAMES = ['web-base', 'web-base-preview', 'web-base-local']
    const expected = { production: site.workerName, preview: `${site.workerName}-preview` }
    const wrongName = (env: string, name: string, right: string) =>
      `${env} → name è "${name}", ma da site/site.ts deve essere "${right}"`

    // Con lo stesso nome il deploy sostituisce il Worker dell'altro. La riga dice già quale nome serve:
    // quella sul valore della base rimasto sarebbe lo stesso errore detto due volte
    it.each(BASE_NAMES)('"%s" in produzione o in anteprima ha una riga sola', (value) => {
      for (const [env, right] of Object.entries(expected)) {
        expect(problems('name', env, value).split('\n')).toEqual([wrongName(env, value, right)])
      }
    })

    it('chi rinomina il progetto e dimentica i tre name vede una riga per blocco', () => {
      const forgotten = problemsAfter((all) => {
        all['']!.name = 'web-base-local'
        all.production!.name = 'web-base'
        all.preview!.name = 'web-base-preview'
      })
      expect(forgotten.split('\n')).toEqual([
        wrongName('primo livello (locale)', 'web-base-local', `${site.workerName}-local`),
        wrongName('production', 'web-base', expected.production),
        wrongName('preview', 'web-base-preview', expected.preview),
      ])
    })

    it.each(BASE_NAMES)(
      '"%s" resta rifiutato come valore della base dove nessun nome è atteso',
      (value) => {
        // Un ambiente aggiunto dal progetto: site/site.ts non dice come deve chiamarsi
        const added = problemsAfter((all) => {
          all.collaudo = { ...structuredClone(all.preview!), name: value }
        })
        expect(added.split('\n')).toContainEqual(
          expect.stringContaining(`collaudo → il blocco ha ancora il name della base (${value}): `),
        )
        expect(added).not.toContain('collaudo → name è')
      },
    )

    it('gli altri valori della base nello stesso blocco restano segnalati', () => {
      const both = problemsAfter((all) => {
        all.production!.name = 'web-base'
        all.production!.r2_buckets[0]!.bucket_name = 'web-base-media'
      })
      expect(both.split('\n')).toEqual([
        wrongName('production', 'web-base', expected.production),
        expect.stringContaining(
          'production → r2_buckets.MEDIA ha ancora il bucket_name della base',
        ),
      ])
    })
  })

  it('un nome che gli somiglia è un altro nome', () => {
    for (const value of ['web-base-media-2', 'mio-web-base-media', 'website-base-media']) {
      expect(problems('bucket_name', 'production', value)).toBe('')
    }
  })

  it('il dominio di esempio non è un valore condiviso: non esiste, e un template può tenerlo', () => {
    const domain = exampleConfig.site.domain
    const change = (all: Configs) => {
      all.production!.routes = [{ pattern: domain, custom_domain: true }]
    }
    expect(domain).toMatch(/\.example$/)
    expect(problemsAfter(change, { domain })).toBe('')
  })

  it('l’elenco è quello che c’è in wrangler.jsonc della base', () => {
    // In un progetto, che ha un altro nome, non c'è nulla da confrontare
    const base = { workerName: BASE_WORKER_NAME, examples: BASE_VALUES }
    expect(findOutdatedExamples(readWranglerConfigs(), ownSite.workerName, [base])).toEqual([])
  })
})

describe('valori di esempio dichiarati da un template (site/template.ts)', () => {
  const NAME = 'prova-template'
  const resources = (env: string) => ({
    namespace_id: `9${env.length}4159265`,
    bucket_name: `${NAME}-media-${env}`,
    database_name: `${NAME}-db-${env}`,
    database_id: `00000000-0000-4000-8000-0000000000${env.length}`,
  })
  type Resources = ReturnType<typeof resources>
  const PUBLISHED = ['production', 'preview']
  /** Tutti i valori di un tipo: locale, produzione e anteprima */
  const examplesOf = (key: keyof Resources) =>
    ['locale', ...PUBLISHED].map((env) => resources(env)[key])
  const examples = {
    namespace_id: examplesOf('namespace_id'),
    bucket_name: examplesOf('bucket_name'),
    database_name: examplesOf('database_name'),
    database_id: examplesOf('database_id'),
  }
  const declared: Templates = [{ workerName: NAME, examples }]

  /** Il template, o un progetto nato da lui se `workerName` è un altro */
  function check(
    workerName: string,
    {
      change,
      list = declared,
      company,
    }: {
      change?: (configs: Configs) => void
      list?: Templates
      company?: { isExample: boolean }
    } = {},
  ) {
    return problemsAfter(
      (all) => {
        const names = ['', ...PUBLISHED]
        for (const env of names) {
          const { namespace_id, bucket_name, ...database } = resources(env || 'locale')
          const config = all[env] as Configs[string] & { d1_databases: object[] }
          config.name =
            { '': `${workerName}-local`, production: workerName }[env] ?? `${workerName}-${env}`
          config.ratelimits = [{ ...config.ratelimits[0]!, namespace_id }]
          config.r2_buckets = [{ ...config.r2_buckets[0]!, bucket_name }]
          config.d1_databases = [{ binding: 'PROVA_DB', ...database }]
        }
        change?.(all)
      },
      { workerName },
      limits,
      publicVars,
      projectEnv,
      list,
      company,
    )
  }

  it('nel template sono ammessi', () => {
    expect(check(NAME)).toBe('')
  })

  describe('con il nome del template e valori che non sono più i suoi', () => {
    // Chi fa nascere un sito dal template, cambia bucket e contatore di produzione e dimentica workerName
    const change = (all: Configs) => {
      all.production!.ratelimits[0]!.namespace_id = '271828182'
      all.production!.r2_buckets[0]!.bucket_name = 'sito-vero-media'
    }
    const TEMPLATE_LIST = /manca in site\/template\.ts|non è più in questo file/
    const { namespace_id, bucket_name } = resources('production')

    it('con i dati aziendali di esempio può essere il template: dice come aggiornare l’elenco', () => {
      for (const company of [undefined, { isExample: true }]) {
        const problems = check(NAME, { change, company }).split('\n')
        expect(problems.slice(0, -1).sort()).toEqual(
          [
            'production → ratelimits.BURST_LIMITER ha un namespace_id che manca in site/template.ts (271828182): aggiungilo, o i progetti nati da questo template lo terranno senza saperlo',
            'production → r2_buckets.MEDIA ha un bucket_name che manca in site/template.ts (sito-vero-media): aggiungilo, o i progetti nati da questo template lo terranno senza saperlo',
            `site/template.ts → namespace_id: "${namespace_id}" non è più in questo file: toglilo`,
            `site/template.ts → bucket_name: "${bucket_name}" non è più in questo file: toglilo`,
          ].sort(),
        )
        // E a chi invece ha un progetto nato da lui, che quell'elenco non deve toccarlo
        expect(problems.at(-1)).toContain(`un progetto nato dal template "${NAME}"`)
        expect(problems.at(-1)).toContain('workerName')
        expect(problems.at(-1)).toContain('docs/DEPLOY.md, passo 2')
      }
    })

    it('con dati aziendali veri è un progetto: dice di cambiare nome, non di toccare l’elenco', () => {
      const problems = check(NAME, { change, company: { isExample: false } }).split('\n')
      expect(problems).toHaveLength(1)
      expect(problems[0]).toContain(`site/site.ts → workerName: è ancora "${NAME}"`)
      expect(problems[0]).toContain('docs/DEPLOY.md, passo 2')
      expect(problems[0]).not.toMatch(TEMPLATE_LIST)
      expect(problems[0]).not.toMatch(/aggiungilo|toglilo/)
    })

    it('cambiato il nome, restano segnalati i valori del template non ancora sostituiti', () => {
      const problems = check('sito-vero', { change, company: { isExample: false } })
      expect(problems).not.toMatch(TEMPLATE_LIST)
      expect(problems).toContain(
        `preview → r2_buckets.MEDIA ha ancora il bucket_name del template "${NAME}"`,
      )
      expect(problems).not.toContain('production → r2_buckets.MEDIA')
    })

    it('finché i valori sono quelli del template non dice nulla: lì si ferma yarn build', () => {
      expect(check(NAME, { company: { isExample: false } })).toBe('')
    })
  })

  it('in un progetto che ha cambiato nome sono rifiutati, in ogni ambiente pubblicato', () => {
    const problems = check('sito-nuovo').split('\n')
    const places = {
      'ratelimits.BURST_LIMITER': 'namespace_id',
      'r2_buckets.MEDIA': 'bucket_name',
      'd1_databases.PROVA_DB': ['database_name', 'database_id'],
    }
    const expected = PUBLISHED.flatMap((env) =>
      Object.entries(places).flatMap(([place, keys]) =>
        [keys].flat().map((key) => {
          const value = resources(env)[key as keyof Resources]
          return `${env} → ${place} ha ancora il ${key} del template "${NAME}" (${value})`
        }),
      ),
    )
    expect(problems.map((problem) => problem.split(': ')[0]).sort()).toEqual(expected.sort())
  })

  it('un valore resta rifiutato anche se cambia ambiente, e da solo', () => {
    const own = (all: Configs) => {
      for (const [env, config] of Object.entries(all)) {
        config.ratelimits[0]!.namespace_id = `48151623${env.length}`
        config.r2_buckets[0]!.bucket_name = `sito-nuovo-${env || 'local'}`
        Object.assign(config, { d1_databases: [] })
      }
    }
    expect(check('sito-nuovo', { change: own })).toBe('')
    const moved = check('sito-nuovo', {
      change: (all) => {
        own(all)
        all.production!.ratelimits[0]!.namespace_id = resources('locale').namespace_id
      },
    })
    expect(moved.split('\n')).toEqual([
      expect.stringContaining('production → ratelimits.BURST_LIMITER ha ancora il namespace_id'),
    ])
  })

  describe('un numero si confronta per quanto vale, non per come è scritto', () => {
    const EXAMPLE = '662601631'
    const list = [{ workerName: NAME, examples: { namespace_id: [EXAMPLE] } }]
    const leftovers = (namespace_id: string) =>
      check('sito-nuovo', {
        list,
        change: (all) => {
          all.production!.ratelimits[0]!.namespace_id = namespace_id
        },
      })

    it.each([
      ...['0662601631', '000662601631', ' 662601631', '662601631 ', '\t662601631\n'],
      ...['+662601631', '662601631.0', '662601631.', ' +0662601631.00 '],
    ])('%j è il valore di esempio', (written) => {
      expect(leftovers(written)).toContain(
        `production → ratelimits.BURST_LIMITER ha ancora il namespace_id del template "${NAME}" (${JSON.stringify(written)}, cioè ${EXAMPLE})`,
      )
    })

    it.each(['6626016310', '66260163', '1662601631'])('%j è un altro valore', (written) => {
      expect(leftovers(written)).toBe('')
    })

    it.each([
      ...['-662601631', '662601631.5', '662601631.01', '6626 01631', '662601631a', '0', ''],
      // Per un programma sono lo stesso numero, ma come li legga Cloudflare non si sa
      ...['6.62601631e8', '662601631e0', '0x277E7F9F', '662_601_631', '６６２６０１６３１'],
    ])('%j non è il valore di esempio: è rifiutato solo per come è scritto', (written) => {
      expect(leftovers(written).split('\n')).toEqual([
        expect.stringContaining(
          'production → ratelimits.BURST_LIMITER ha un namespace_id che non è',
        ),
      ])
    })

    it('per un valore di esempio scritto in un altro modo basta la sua riga', () => {
      expect(leftovers('0662601631').split('\n')).toEqual([
        expect.stringContaining('ha ancora il namespace_id del template'),
      ])
    })

    it('numeri grandi e vicini restano diversi', () => {
      // Oltre 2^53 un numero di JavaScript li confonderebbe
      const big = [{ workerName: NAME, examples: { namespace_id: ['9007199254740992'] } }]
      const written = (namespace_id: string) => (all: Configs) => {
        all.production!.ratelimits[0]!.namespace_id = namespace_id
      }
      expect(check('sito-nuovo', { list: big, change: written('9007199254740993') })).toBe('')
      expect(check('sito-nuovo', { list: big, change: written('09007199254740992') })).toContain(
        'cioè 9007199254740992',
      )
    })

    it('un nome fatto di cifre resta un nome: "0123" e "123" sono due bucket', () => {
      const names = [{ workerName: NAME, examples: { bucket_name: ['123'], database_id: ['123'] } }]
      const written = (value: string) => (all: Configs) => {
        all.production!.r2_buckets[0]!.bucket_name = value
        Object.assign(all.production!, {
          d1_databases: [{ binding: 'PROVA_DB', database_id: value }],
        })
      }
      expect(check('sito-nuovo', { list: names, change: written('0123') })).toBe('')
      expect(check('sito-nuovo', { list: names, change: written('123') })).not.toBe('')
    })

    it('nel template l’elenco può avere lo stesso numero scritto in un altro modo', () => {
      const own = { ...examples, namespace_id: examples.namespace_id.map((id) => `0${id}`) }
      expect(check(NAME, { list: [{ workerName: NAME, examples: own }] })).toBe('')
    })
  })

  it('senza dichiarazione non cambia nulla', () => {
    expect(check('sito-nuovo', { list: [] })).toBe('')
  })

  it('un template nato da un altro template dichiara i suoi, e valgono entrambi gli elenchi', () => {
    const own = { workerName: 'altro-template', examples: { namespace_id: ['271828182'] } }
    const list = [...declared, own]
    const mixed = (all: Configs) => {
      all.production!.ratelimits[0]!.namespace_id = '271828182'
    }
    const problems = check('sito-nuovo', { list, change: mixed })
    expect(problems).toContain('namespace_id del template "altro-template" (271828182)')
    expect(problems).toContain(`namespace_id del template "${NAME}"`)
  })

  it('un template può elencare anche un indirizzo o una variabile', () => {
    const urls = { pattern: ['app.prova.example'], PUBLIC_APP_URL: ['https://app.prova.example'] }
    const list = [{ workerName: NAME, examples: { ...examples, ...urls } }]
    const change = (all: Configs) => {
      all.production!.routes!.push({ pattern: 'app.prova.example', custom_domain: true })
      all.production!.vars.PUBLIC_APP_URL = 'https://app.prova.example'
    }
    expect(check(NAME, { list, change })).toBe('')
    const problems = check('sito-nuovo', { list, change })
    expect(problems).toMatch(/production → routes\.\d+ ha ancora il pattern del template/)
    expect(problems).toContain('production → vars ha ancora il PUBLIC_APP_URL del template')
  })

  describe('cosa fare con un valore rimasto', () => {
    const STEP_2 =
      "scegline uno che nessun altro progetto dell'account usa (docs/DEPLOY.md, passo 2)"
    const PROJECT_STEPS =
      'sostituiscilo con quello di questo progetto (docs/DEPLOY.md, "Passi del progetto")'
    const urls = { BETTER_AUTH_URL: ['https://prova-template-preview.example.workers.dev'] }
    const change = (all: Configs) => {
      all.preview!.vars.BETTER_AUTH_URL = urls.BETTER_AUTH_URL[0]!
    }
    const endOf = (problems: string, key: string) =>
      problems
        .split('\n')
        .filter((problem) => problem.includes(` ha ancora il ${key} del template`))
        .map((problem) => problem.slice(problem.indexOf('): ') + 3))

    it('contatori e bucket rimandano al passo che ne parla, il resto ai passi del progetto', () => {
      const list = [{ workerName: NAME, examples: { ...examples, ...urls } }]
      const problems = check('sito-nuovo', { list, change })
      for (const key of ['namespace_id', 'bucket_name']) {
        expect(endOf(problems, key), key).toEqual([STEP_2, STEP_2])
      }
      // Il passo 2 non parla di database né di indirizzi: mandarci chi legge lo lascia senza risposta
      for (const key of ['database_id', 'database_name']) {
        expect(endOf(problems, key), key).toEqual([PROJECT_STEPS, PROJECT_STEPS])
      }
      expect(endOf(problems, 'BETTER_AUTH_URL')).toEqual([PROJECT_STEPS])
    })

    it('il template può dire cosa fare, campo per campo', () => {
      const hints = {
        database_id:
          'crea il database e scrivi qui il suo identificativo (docs/DEPLOY.md, "Database")',
        BETTER_AUTH_URL: 'scrivi l’indirizzo della tua anteprima (docs/AUTH.md)',
      }
      const list = [{ workerName: NAME, examples: { ...examples, ...urls }, hints }]
      expect(check(NAME, { list, change })).toBe('')
      const problems = check('sito-nuovo', { list, change })
      expect(endOf(problems, 'database_id')).toEqual([hints.database_id, hints.database_id])
      expect(endOf(problems, 'BETTER_AUTH_URL')).toEqual([hints.BETTER_AUTH_URL])
      // Dove il template non dice nulla resta il rimando di sempre
      expect(endOf(problems, 'namespace_id')).toEqual([STEP_2, STEP_2])
      expect(endOf(problems, 'database_name')).toEqual([PROJECT_STEPS, PROJECT_STEPS])
    })

    it('un suggerimento vale solo per un campo elencato, e non può essere vuoto', () => {
      const valid = { workerName: NAME, examples, hints: { database_id: 'crea il database' } }
      expect(templatesSchema.safeParse([valid]).success).toBe(true)
      for (const hints of [{ database: 'refuso nel nome' }, { database_id: ' ' }]) {
        const wrong = [{ workerName: NAME, examples, hints }]
        expect(templatesSchema.safeParse(wrong).success, JSON.stringify(hints)).toBe(false)
      }
    })
  })

  it('un valore di primo livello, come il nome del Worker, sta nel blocco', () => {
    const list = [{ workerName: NAME, examples: { ...examples, name: [NAME, `${NAME}-preview`] } }]
    expect(check(NAME, { list })).toBe('')
    // In un ambiente aggiunto dal progetto, di cui site/site.ts non dice il nome
    const problems = check('sito-nuovo', {
      list,
      change: (all) => {
        all.collaudo = { ...structuredClone(all.preview!), name: NAME }
      },
    })
    expect(problems.split('\n')).toContainEqual(
      expect.stringContaining(
        `collaudo → il blocco ha ancora il name del template "${NAME}" (${NAME}): `,
      ),
    )
    // In produzione il nome atteso si sa: basta quella riga
    const forgotten = check('sito-nuovo', {
      list,
      change: (all) => {
        all.production!.name = NAME
      },
    })
    expect(forgotten.split('\n').filter((problem) => problem.includes(' name '))).toEqual([
      `production → name è "${NAME}", ma da site/site.ts deve essere "sito-nuovo"`,
    ])
  })

  // Un elenco rimasto indietro non protegge più nessuno, e nessuno se ne accorgerebbe
  it('nel template l’elenco deve corrispondere a wrangler.jsonc', () => {
    const stale = check(NAME, {
      change: (all) => {
        all.production!.ratelimits[0]!.namespace_id = '161803398'
      },
    }).split('\n')
    expect(stale).toEqual([
      expect.stringMatching(/production → ratelimits\.BURST_LIMITER .*namespace_id.*161803398/),
      expect.stringContaining(`"${resources('production').namespace_id}" non è più in`),
      // Per chi ha un progetto nato dal template: vedi il gruppo di test qui sopra
      expect.stringContaining(`un progetto nato dal template "${NAME}"`),
    ])
    // Un tipo di risorsa che l'elenco non nomina affatto
    const { database_id: _, ...partial } = examples
    const missing = check(NAME, { list: [{ workerName: NAME, examples: partial }] })
    for (const env of PUBLISHED) {
      expect(missing).toContain(`${env} → d1_databases.PROVA_DB ha un database_id`)
    }
  })

  it('rifiuta un elenco scritto male', () => {
    expect(templatesSchema.safeParse([]).success).toBe(true)
    expect(templatesSchema.safeParse(declared).success).toBe(true)
    for (const wrong of [
      [{ workerName: 'Nome Sbagliato', examples }],
      [{ workerName: NAME, examples: {} }],
      [{ workerName: NAME, examples: { namespace_id: [] } }],
      [{ workerName: NAME, examples: { namespace_id: [''] } }],
      [{ workerName: NAME, examples: { 'Namespace ID': ['1'] } }],
      // Due elenchi con lo stesso nome: aggiornandone uno solo l'altro resterebbe indietro
      [...declared, ...declared],
    ]) {
      expect(templatesSchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false)
    }
  })
})

it('legge la dimensione compressa dall’output di Wrangler', () => {
  expect(readGzipSize('Total Upload: 794.79 KiB / gzip: 219.35 KiB')).toBe(219.35)
  expect(readGzipSize('')).toBeNull()
})
