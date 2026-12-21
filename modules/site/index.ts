/**
 * Collega la cartella `site/` all'app: ne controlla i dati, blocca il build se il sito non è
 * pubblicabile e rende disponibile al browser solo ciò che è pubblico (`#build/site-public`).
 */
import { resolve } from 'node:path'
import { addTemplate, addTypeTemplate, defineNuxtModule, useLogger } from '@nuxt/kit'
import { limitsSchema } from '../../shared/site/limits-schema.ts'
import { companySchema } from '../../shared/site/company-schema.ts'
import {
  findConfigProblems,
  findMissingLegalPages,
  findPublishBlockers,
  findWarnings,
  type RoutePage,
} from './checks.ts'
import { loadSiteConfig, type SiteConfig } from './load.ts'

const list = (items: string[]) => items.map((item) => `  - ${item}`).join('\n')

/** Solo questi dati finiscono nel browser: niente destinatario del form, limiti o nomi interni. */
function publicSiteData(config: SiteConfig) {
  const { site, company } = config
  const { content, form } = limitsSchema.parse(config.limits)
  return {
    company: companySchema.parse(company),
    site: {
      projectName: site.projectName,
      domain: site.domain,
      locales: site.locales,
      defaultLocale: site.defaultLocale,
      themeColor: site.themeColor,
      policyVersion: site.policyVersion,
      legalPages: site.legalPages,
      thirdPartyServices: site.thirdPartyServices.map(({ id, name, category }) => ({
        id,
        name,
        category,
      })),
    },
    cookies: config.cookies,
    formLimits: {
      nameMaxLength: content.nameMaxLength,
      emailMaxLength: content.emailMaxLength,
      messageMaxLength: content.messageMaxLength,
      maxLinks: content.maxLinks,
      minSeconds: form.minSeconds,
    },
  }
}

export type PublicSiteData = ReturnType<typeof publicSiteData>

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

    const data = publicSiteData(config)
    addTemplate({
      filename: 'site-public.mjs',
      getContents: () =>
        Object.entries(data)
          .map(([name, value]) => `export const ${name} = ${JSON.stringify(value, null, 2)}`)
          .join('\n'),
    })
    addTypeTemplate({
      filename: 'site-public.d.ts',
      getContents: () =>
        [
          "import type { PublicSiteData } from '../modules/site/index.ts'",
          ...Object.keys(data).map(
            (name) => `export declare const ${name}: PublicSiteData['${name}']`,
          ),
        ].join('\n'),
    })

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
