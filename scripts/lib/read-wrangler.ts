import { relative } from 'node:path'
import { experimental_readRawConfig, unstable_readConfig } from 'wrangler'
import { LOCAL_ENV, type WranglerEnvConfig } from './wrangler-config.ts'

const CONFIG_FILE = 'wrangler.jsonc'

/** Ambienti dichiarati in wrangler.jsonc, senza quello locale di primo livello. */
export function listEnvironments(config = CONFIG_FILE): string[] {
  const { rawConfig } = experimental_readRawConfig({ config })
  return Object.keys(rawConfig.env ?? {})
}

/**
 * Configurazione effettiva di ogni ambiente, con i valori ereditati già risolti da Wrangler. Un altro
 * file lo indicano solo i test.
 */
export function readWranglerConfigs(config = CONFIG_FILE): Record<string, WranglerEnvConfig> {
  return Object.fromEntries(
    [LOCAL_ENV, ...listEnvironments(config)].map((env) => [
      env,
      unstable_readConfig({ config, env }, { hideWarnings: true }),
    ]),
  )
}

/** Ciò che `wrangler deploy` pubblica in un ambiente: il Worker e la cartella dei file statici. */
export function readPublishedPaths(env: string): string[] {
  const { main, assets } = unstable_readConfig({ config: CONFIG_FILE, env }, { hideWarnings: true })
  return [main, assets?.directory].flatMap((path) => (path ? [relative('.', path)] : []))
}

/**
 * Falso in un sito tutto statico (`assets.not_found_handling` diverso da "none"): a chi apre nel
 * browser un indirizzo che non è un file risponde Cloudflare, con la pagina 404 o quella iniziale e
 * con le intestazioni che `_headers` dà a quel percorso. Il Worker riceve solo le altre richieste
 * (`fetch`, script, immagini), a meno di `run_worker_first`.
 */
export function navigationsReachWorker(): boolean {
  const { assets } = unstable_readConfig(
    { config: CONFIG_FILE, env: LOCAL_ENV },
    { hideWarnings: true },
  )
  const handling = assets?.not_found_handling ?? 'none'
  return handling === 'none' || assets?.run_worker_first === true
}
