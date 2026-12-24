/** Controlla che wrangler.jsonc e `site/` non si contraddicano. Fa parte di `yarn lint`. */
import { findConfigProblems, findTemplateProblems } from '../modules/site/checks.ts'
import { loadSiteConfig } from '../modules/site/load.ts'
import { readWranglerConfigs } from './lib/read-wrangler.ts'
import { findWranglerProblems } from './lib/wrangler-config.ts'
import { projectEnv, publicVars } from '../site/env.ts'
import { templates } from '../site/template.ts'

const config = await loadSiteConfig(process.cwd())
const problems = [
  ...findConfigProblems(config),
  ...findTemplateProblems(templates),
  ...findWranglerProblems(readWranglerConfigs(), {
    ...config,
    publicVars,
    projectEnv,
    templates,
  }).map((problem) => `wrangler.jsonc: ${problem}`),
]

if (problems.length > 0) {
  console.error(`Configurazione non coerente:\n${problems.map((item) => `  - ${item}`).join('\n')}`)
  process.exitCode = 1
} else {
  console.log('Configurazione coerente: site/ e wrangler.jsonc')
}
