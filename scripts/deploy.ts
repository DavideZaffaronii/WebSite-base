/**
 * `yarn deploy`: costruisce il sito e lo pubblica, in produzione o con `--env preview` in anteprima.
 * Si rifiuta se nella shell o in un file `.env` c'è una variabile che cambia il build (es.
 * ALLOW_EXAMPLE_DATA) o la destinazione (es. WRANGLER_CI_OVERRIDE_NAME): andrebbe online un sito con
 * dati di esempio, senza pagine legali o costruito in un altro momento, oppure finirebbe altrove.
 * Guida: docs/DEPLOY.md.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { collectVariables, findRefusal, planDeploy, runDeploy, type Step } from './lib/deploy.ts'

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const args = process.argv.slice(2)
const env = collectVariables(args, process.env, (name) =>
  existsSync(name) ? readFileSync(name, 'utf8') : undefined,
)

// Prima di leggere qualunque altra cosa: con una di quelle variabili non parte nemmeno il build
const refusal = findRefusal(args, env)
if (refusal) fail(refusal)

const { listEnvironments, readPublishedPaths } = await import('./lib/read-wrangler.ts')
const plan = planDeploy(args, env, listEnvironments())
if (!plan.ok) fail(plan.message)

function run([command, ...args]: Step): boolean {
  const [program, programArgs] =
    command === 'wrangler'
      ? [process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args]]
      : [command, args]
  return spawnSync(program, programArgs, { stdio: 'inherit' }).status === 0
}

const published = readPublishedPaths(plan.target)
const failure = runDeploy(plan.steps, { rootDir: process.cwd(), published, run })
if (failure) fail(failure)
