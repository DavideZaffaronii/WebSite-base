/**
 * Riconosce i comandi che pubblicano il Worker del sito senza passare da `yarn deploy`. Un progetto può
 * tenere in scripts/ un altro Worker, per esempio uno strumento di prova, con la sua configurazione:
 * pubblicarlo con Wrangler è lecito. Nel dubbio il comando conta come una pubblicazione del sito.
 */
import { relative, resolve } from 'node:path'
import { experimental_readRawConfig } from 'wrangler'
import { readWranglerConfigs } from '../../scripts/lib/read-wrangler.ts'

const SITE_WORKERS = Object.values(readWranglerConfigs()).map(({ name }) => name)
/** Senza `--config`, o con uno di questi, Wrangler usa la configurazione del sito */
const SITE_CONFIGS = ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml']

/** Valori di un'opzione, scritta `--nome valore`, `--nome=valore` o con la lettera breve. */
function optionValues(args: readonly string[], ...names: string[]): string[] {
  return args.flatMap((arg, index) => {
    const [name = '', ...value] = arg.split('=')
    if (!names.includes(name)) return []
    return [value.length > 0 ? value.join('=') : (args[index + 1] ?? '')]
  })
}

const isInside = (path: string, folder: string) => !relative(folder, path).startsWith('..')

/** La configurazione è di un altro Worker: altri nomi, e niente che esca dal build del sito. */
function isOtherWorker(config: string, rootDir: string): boolean {
  const path = resolve(rootDir, config)
  if (SITE_CONFIGS.some((name) => path === resolve(rootDir, name))) return false
  try {
    const { rawConfig } = experimental_readRawConfig({ config: path })
    const { name, env = {} } = rawConfig
    const names = [
      name,
      // Un ambiente senza `name` prende quello di primo livello più il proprio
      ...Object.entries(env).map(([key, value]) => value.name ?? `${name}-${key}`),
    ]
    if (!name || names.some((value) => SITE_WORKERS.includes(value))) return false
    const published = [rawConfig, ...Object.values(env)].flatMap(({ main, assets }) =>
      [main, assets?.directory].filter((value) => value !== undefined),
    )
    // Una copia di wrangler.jsonc con un altro nome pubblicherebbe comunque il sito
    return published.every((value) => {
      const [folder = ''] = relative(rootDir, resolve(path, '..', value)).split('/')
      return isInside(resolve(path, '..', value), rootDir) && !folder.startsWith('.output')
    })
  } catch {
    // Non esiste o non si legge: non si sa cosa pubblica
    return false
  }
}

/** Opzioni di `wrangler deploy` e `wrangler versions upload` senza un valore (Wrangler 4.176) */
const FLAGS = [
  ...['--dry-run', '--minify', '--keep-vars', '--no-bundle', '--latest', '--strict', '--logpush'],
  ...['--upload-source-maps', '--autoconfig', '--install-skills', '--x-route-zones'],
  ...['--experimental-route-zones', '--yes', '-y', '--help', '-h'],
]
/** Parole del comando: `deploy`, `versions upload`, `versions deploy`, `triggers deploy`… */
const COMMAND_WORDS = ['deploy', 'upload', 'versions', 'triggers', 'pages']

/**
 * File scritti sulla riga di comando senza un'opzione davanti. Il primo sostituisce `main` della
 * configurazione. La parola dopo un'opzione che qui non è nota conta come il suo valore.
 */
function positionals(args: readonly string[]): string[] {
  return args.filter((arg, index) => {
    if (arg.startsWith('-') || COMMAND_WORDS.includes(arg)) return false
    const before = args[index - 1] ?? ''
    return !before.startsWith('-') || before.includes('=') || FLAGS.includes(before)
  })
}

/** Una prova senza pubblicare. Per Wrangler `--dry-run false` e `--no-dry-run` pubblicano davvero. */
function isDryRun(args: readonly string[]): boolean {
  const isDenied = args.some(
    (arg, index) =>
      arg === '--no-dry-run' ||
      (arg.startsWith('--dry-run=') && arg !== '--dry-run=true') ||
      (arg === '--dry-run' && args[index + 1] === 'false'),
  )
  return !isDenied && args.some((arg) => arg === '--dry-run' || arg === '--dry-run=true')
}

/**
 * Dà al Worker un altro nome, come `--name`, ma da fuori del comando: scritta davanti, con `env` o
 * esportata prima sulla stessa riga. `yarn deploy` la rifiuta per lo stesso motivo.
 */
const NAME_VARIABLE = /\bWRANGLER_CI_OVERRIDE_NAME=/

function publishesSite(command: string, rootDir: string, renames: boolean): boolean {
  const words = command.trim().split(/\s+/)
  const start = words.findIndex((word) => /(?:^|\/)wrangler(?:\.js|@[\w.^~-]+)?$/.test(word))
  if (start === -1) return false
  const args = words.slice(start + 1).map((word) => word.replace(/^["']|["']$/g, ''))
  // `deploy`, ma anche `versions upload` e `versions deploy`, che insieme fanno la stessa cosa
  const isPublishing = args.includes('deploy') || args.includes('upload')
  if (!isPublishing || isDryRun(args)) return false
  const configs = optionValues(args, '--config', '-c')
  return (
    configs.length === 0 ||
    renames ||
    // Cambiano la cartella da cui si legge il percorso, o il nome del Worker
    optionValues(args, '--cwd', '--name').length > 0 ||
    // Cambiano ciò che si pubblica: la configurazione di un altro Worker non dice più cosa va online
    optionValues(args, '--assets').length > 0 ||
    positionals(args).length > 0 ||
    !configs.every((config) => isOtherWorker(config, rootDir))
  )
}

/** I comandi di una riga di shell che pubblicano il sito. */
export function findSiteDeploys(line: string, rootDir = '.'): string[] {
  const renames = NAME_VARIABLE.test(line)
  return line
    .split(/&&|\|\||[;|&\n]/)
    .map((command) => command.trim())
    .filter((command) => publishesSite(command, resolve(rootDir), renames))
}
