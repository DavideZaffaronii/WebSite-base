import { relative } from 'node:path'
import { experimental_readRawConfig, unstable_readConfig } from 'wrangler'
import { LOCAL_ENV, type WranglerEnvConfig } from './wrangler-config.ts'

const CONFIG_FILE = 'wrangler.jsonc'

/** Ambienti dichiarati in wrangler.jsonc, senza quello locale di primo livello. */
export function listEnvironments(): string[] {
  const { rawConfig } = experimental_readRawConfig({ config: CONFIG_FILE })
  return Object.keys(rawConfig.env ?? {})
}

/** Configurazione effettiva di ogni ambiente, con i valori ereditati già risolti da Wrangler. */
export function readWranglerConfigs(): Record<string, WranglerEnvConfig> {
  return Object.fromEntries(
    [LOCAL_ENV, ...listEnvironments()].map((env) => [
      env,
      unstable_readConfig({ config: CONFIG_FILE, env }, { hideWarnings: true }),
    ]),
  )
}

/** Ciò che `wrangler deploy` pubblica in un ambiente: il Worker e la cartella dei file statici. */
export function readPublishedPaths(env: string): string[] {
  const { main, assets } = unstable_readConfig({ config: CONFIG_FILE, env }, { hideWarnings: true })
  return [main, assets?.directory].flatMap((path) => (path ? [relative('.', path)] : []))
}
