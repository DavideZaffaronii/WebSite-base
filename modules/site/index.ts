/**
 * Collega la cartella `site/` all'app: ne controlla i dati, blocca il build se il sito non è
 * pubblicabile e rende disponibile al browser solo ciò che è pubblico (`#site-public`).
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  addServerTemplate,
  addTemplate,
  addTypeTemplate,
  defineNuxtModule,
  installModule,
  useLogger,
} from '@nuxt/kit'
import type { Nitro } from 'nitropack/types'
import type { Templates } from '../../shared/site/template-schema.ts'
import {
  findConfigProblems,
  findEncodedPagePaths,
  findMissingLegalPages,
  findPublishBlockers,
  findRouteCspProblems,
  findTemplateProblems,
  findWarnings,
  type RoutePage,
} from './checks.ts'
import { loadSiteConfig, loadTemplates } from './load.ts'
import { enforcePublishedPlaceholders } from './placeholders.ts'
import { publicSiteData, serverSiteData } from './site-data.ts'

const list = (items: string[]) => items.map((item) => `  - ${item}`).join('\n')

const toModule = (data: object) =>
  Object.entries(data)
    .map(([name, value]) => `export const ${name} = ${JSON.stringify(value, null, 2)}`)
    .join('\n')

/** Tipi del modulo virtuale, visibili dall'app, dal server e dagli strumenti. */
function addModuleTypes(
  name: string,
  filename: `${string}.d.ts`,
  data: object,
  type: 'PublicSiteData' | 'ServerSiteData',
) {
  // import() e non `import type`: dentro `declare module` un percorso relativo varrebbe `any`
  const source = `import('../../modules/site/site-data.ts').${type}`
  const members = Object.keys(data).map((key) => `  export const ${key}: ${source}['${key}']`)
  addTypeTemplate(
    {
      filename,
      getContents: () => [`declare module '${name}' {`, ...members, '}'].join('\n'),
    },
    { nuxt: true, nitro: true, node: true, shared: true },
  )
}

/**
 * Valori della base o di un template rimasti in wrangler.jsonc: il sito pubblicato condividerebbe
 * contatori e immagini con un altro. `yarn lint` li segnala già, ma `yarn deploy` esegue solo il build.
 * Nella base, che ha i propri e non dichiara template, non c'è nulla da confrontare: si evita di caricare
 * Wrangler, che è pesante.
 */
async function findExampleLeftovers(workerName: string, templates: Templates): Promise<string[]> {
  const { BASE_WORKER_NAME, findPublishedLeftovers } =
    await import('../../scripts/lib/template-values.ts')
  if (workerName === BASE_WORKER_NAME && templates.length === 0) return []
  const { readWranglerConfigs } = await import('../../scripts/lib/read-wrangler.ts')
  return findPublishedLeftovers(readWranglerConfigs(), workerName, templates).map(
    (problem) => `wrangler.jsonc: ${problem}`,
  )
}

export default defineNuxtModule({
  meta: { name: 'site' },
  async setup(_options, nuxt) {
    const logger = useLogger('site')
    const config = await loadSiteConfig(nuxt.options.rootDir)
    const templates = await loadTemplates(nuxt.options.rootDir)

    const problems = [...findConfigProblems(config), ...findTemplateProblems(templates)]
    const assertValid = (found: string[]) => {
      if (found.length === 0) return
      throw new Error(`Configurazione del progetto non valida:\n${list(found)}`)
    }
    assertValid(problems)

    // In sviluppo una modifica in site/ riavvia il server da zero, così i dati vengono riletti
    nuxt.options.watch.push(config.dir)
    nuxt.hook('builder:watch', async (_event, path) => {
      const changed = resolve(nuxt.options.srcDir, path)
      if (changed.startsWith(`${config.dir}/`)) await nuxt.callHook('restart', { hard: true })
    })

    const publicData = publicSiteData(config)
    const { dst } = addTemplate({
      filename: 'site-public.mjs',
      getContents: () => toModule(publicData),
    })
    nuxt.options.alias['#site-public'] = dst
    addModuleTypes('#site-public', 'types/site-public.d.ts', publicData, 'PublicSiteData')

    const serverData = serverSiteData(config)
    addServerTemplate({ filename: '#site-server', getContents: () => toModule(serverData) })
    addModuleTypes('#site-server', 'types/site-server.d.ts', serverData, 'ServerSiteData')

    // L'elenco dei domini usa e getta pesa oltre 200 KB: entra nel Worker solo se è attivo
    addServerTemplate({
      filename: '#disposable-domains',
      getContents: () =>
        serverData.limits.emailDomain.blockDisposable
          ? `export const loadDisposableCheck = () =>
  import('disposable-email-domains-js').then((module) => module.isDisposableEmailDomain)`
          : 'export const loadDisposableCheck = null',
    })

    for (const warning of findWarnings(config)) logger.warn(warning)

    // Pagine del build alternativo degli e2e. Solo con SITE_DIR, che impedisce di pubblicare
    const testModule = resolve(config.dir, 'module.ts')
    if (process.env.SITE_DIR && existsSync(testModule)) await installModule(testModule)

    let missingLegalPages: string[] = []
    let encodedPagePaths: string[] = []
    let resolvedPages: RoutePage[] = []
    // Registrato per ultimo: le pagine hanno già i percorsi tradotti da @nuxtjs/i18n
    nuxt.hook('modules:done', () => {
      nuxt.hook('pages:resolved', (pages) => {
        resolvedPages = pages as RoutePage[]
        missingLegalPages = findMissingLegalPages(config.site, resolvedPages)
        encodedPagePaths = findEncodedPagePaths(resolvedPages)
      })
    })

    // Lette da Nitro e non da `nuxt.options`: qui ci sono anche le regole dei moduli e delle pagine
    let nitro: Nitro | undefined
    nuxt.hook('nitro:init', (instance) => {
      nitro = instance
      // A build finito: le pagine prerenderizzate e il pacchetto del Worker sono già scritti
      instance.hooks.hook('compiled', () => {
        if (nuxt.options.dev || nuxt.options._prepare) return
        enforcePublishedPlaceholders({
          outputDir: instance.options.output.dir,
          allow: process.env.ALLOW_EXAMPLE_DATA === 'true',
          warn: (message) => logger.warn(message),
        })
      })
    })

    nuxt.hook('build:before', async () => {
      // `nuxt prepare` e Vitest non pubblicano nulla. `options.test` da solo non basta: vale anche con
      // TEST=1 o NODE_ENV=test nell'ambiente, e un build vero salterebbe il controllo
      if (nuxt.options._prepare || (nuxt.options.test && process.env.VITEST)) return
      assertValid(findRouteCspProblems(nitro?.options.routeRules ?? {}, resolvedPages))
      // Non è una mancanza del template: ALLOW_EXAMPLE_DATA non lo fa passare
      if (encodedPagePaths.length > 0) {
        const problem =
          `indirizzi di pagina non ammessi: ${encodedPagePaths.join(', ')}\n` +
          'Contengono lettere accentate, spazi o altri caratteri che in un indirizzo vanno codificati: ' +
          'nella sitemap finirebbero in una forma che risponde 404. Usa solo lettere senza accento, ' +
          'cifre e trattini (es. /it/caffe): rinomina il file in app/pages/ o il percorso tradotto ' +
          'in definePageMeta.'
        if (!nuxt.options.dev) throw new Error(`Build bloccato, ${problem}`)
        logger.warn(`Il build si fermerebbe, ${problem}`)
      }
      const blockers = [
        ...findPublishBlockers(config, missingLegalPages, process.env, templates),
        ...(await findExampleLeftovers(config.site.workerName, templates)),
      ]
      if (blockers.length === 0) return
      if (nuxt.options.dev || process.env.ALLOW_EXAMPLE_DATA === 'true') {
        logger.warn(`Il sito non è ancora pubblicabile:\n${list(blockers)}`)
        return
      }
      throw new Error(
        `Build bloccato, il sito non è pubblicabile:\n${list(blockers)}\n` +
          'Solo per provare il template: ALLOW_EXAMPLE_DATA=true yarn build',
      )
    })
  },
})
