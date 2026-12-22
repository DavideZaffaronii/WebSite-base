/** Controlla che wrangler.jsonc e `site/` non si contraddicano. Fa parte di `yarn lint`. */
import { findConfigProblems } from '../modules/site/checks.ts'
import { loadSiteConfig } from '../modules/site/load.ts'
import { readWranglerConfigs } from './lib/read-wrangler.ts'
import { findWranglerProblems } from './lib/wrangler-config.ts'
import { projectEnv, publicVars } from '../site/env.ts'

const config = await loadSiteConfig(process.cwd())
const problems = [
  ...findConfigProblems(config),
  ...findWranglerProblems(readWranglerConfigs(), { ...config, publicVars, projectEnv }).map(
    (problem) => `wrangler.jsonc: ${problem}`,
  ),
]

if (problems.length > 0) {
  console.error(`Configurazione non coerente:\n${problems.map((item) => `  - ${item}`).join('\n')}`)
  process.exitCode = 1
} else {
  console.log('Configurazione coerente: site/ e wrangler.jsonc')
}
