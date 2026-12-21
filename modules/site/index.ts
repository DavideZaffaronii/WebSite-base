/**
 * Collega la cartella `site/` all'app: ne controlla i dati, blocca il build se il sito non è
 * pubblicabile e rende disponibile al browser solo ciò che è pubblico (`#build/site-public`).
 */
import { resolve } from 'node:path'
import {
  addServerTemplate,
  addTemplate,
  addTypeTemplate,
  defineNuxtModule,
  useLogger,
} from '@nuxt/kit'
import {
  findConfigProblems,
  findMissingLegalPages,
  findPublishBlockers,
  findWarnings,
  type RoutePage,
} from './checks.ts'
import { loadSiteConfig } from './load.ts'
import { publicSiteData, serverSiteData } from './site-data.ts'

const list = (items: string[]) => items.map((item) => `  - ${item}`).join('\n')

const toModule = (data: object) =>
  Object.entries(data)
    .map(([name, value]) => `export const ${name} = ${JSON.stringify(value, null, 2)}`)
    .join('\n')

const toTypes = (data: object, type: string) =>
  [
    `import type { ${type} } from '../modules/site/site-data.ts'`,
    ...Object.keys(data).map((name) => `export declare const ${name}: ${type}['${name}']`),
  ].join('\n')

export default defineNuxtModule({
  meta: { name: 'site' },
  async setup(_options, nuxt) {
    const logger = useLogger('site')
    const config = await loadSiteConfig(nuxt.options.rootDir)

    const problems = findConfigProblems(config)
    if (problems.length > 0) {
      throw new Error(`Configurazione del progetto non valida:\n${list(problems)}`)
    }

    nuxt.options.alias['#site'] = config.dir
    // In sviluppo una modifica in site/ riavvia il server da zero, così i dati vengono riletti
    nuxt.options.watch.push(config.dir)
    nuxt.hook('builder:watch', async (_event, path) => {
      const changed = resolve(nuxt.options.srcDir, path)
      if (changed.startsWith(`${config.dir}/`)) await nuxt.callHook('restart', { hard: true })
    })

    const publicData = publicSiteData(config)
    addTemplate({ filename: 'site-public.mjs', getContents: () => toModule(publicData) })
    addTypeTemplate({
      filename: 'site-public.d.ts',
      getContents: () => toTypes(publicData, 'PublicSiteData'),
    })

    const serverData = serverSiteData(config)
    addServerTemplate({ filename: '#site-server', getContents: () => toModule(serverData) })
    addTypeTemplate(
      {
        filename: 'types/site-server.d.ts',
        getContents: () =>
          [
            "declare module '#site-server' {",
            "  import type { ServerSiteData } from '../../modules/site/site-data.ts'",
            ...Object.keys(serverData).map(
              (name) => `  export const ${name}: ServerSiteData['${name}']`,
            ),
            '}',
          ].join('\n'),
      },
      { nitro: true, nuxt: true },
    )

    for (const warning of findWarnings(config)) logger.warn(warning)

    let missingLegalPages: string[] = []
    // Registrato per ultimo: le pagine hanno già i percorsi tradotti da @nuxtjs/i18n
    nuxt.hook('modules:done', () => {
      nuxt.hook('pages:resolved', (pages) => {
        missingLegalPages = findMissingLegalPages(config.site, pages as RoutePage[])
      })
    })

    nuxt.hook('build:before', () => {
      // `nuxt prepare` e i test non pubblicano nulla
      if (nuxt.options._prepare || nuxt.options.test) return
      const blockers = findPublishBlockers(config, missingLegalPages)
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
