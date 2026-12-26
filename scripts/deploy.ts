/**
 * `yarn deploy`: costruisce il sito e lo pubblica, in produzione o con `--env preview` in anteprima.
 * Si rifiuta se nella shell o in un file `.env` c'è una variabile che cambia il build (es.
 * ALLOW_EXAMPLE_DATA) o la destinazione (es. WRANGLER_CI_OVERRIDE_NAME): andrebbe online un sito con
 * dati di esempio, senza pagine legali o costruito in un altro momento, oppure finirebbe altrove.
 * Si rifiuta anche se la cartella contiene qualcosa che non è in un commit e che cambia il sito.
 * Guida: docs/DEPLOY.md.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import {
  collectVariables,
  environmentFor,
  findRefusal,
  findYarnFileRefusal,
  planDeploy,
  runDeploy,
  YARN_FILE,
  type Step,
} from './lib/deploy.ts'
import { findTreeRefusal, readTreeState } from './lib/deploy-tree.ts'

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const args = process.argv.slice(2)
const readFile = (name: string) => (existsSync(name) ? readFileSync(name, 'utf8') : undefined)
const env = collectVariables(args, process.env, readFile)

// Prima di leggere qualunque altra cosa: con una di quelle variabili non parte nemmeno il build
const refusal = findRefusal(args, env) ?? findYarnFileRefusal(readFile(YARN_FILE) ?? '')
if (refusal) fail(refusal)

const { listEnvironments, readPublishedPaths } = await import('./lib/read-wrangler.ts')
const plan = planDeploy(args, env, listEnvironments())
if (!plan.ok) fail(plan.message)

const treeRefusal = findTreeRefusal(readTreeState(process.cwd()))
if (treeRefusal) fail(treeRefusal)

function run(step: Step): boolean {
  const [command, ...args] = step
  const [program, programArgs] =
    command === 'wrangler'
      ? [process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args]]
      : [command, args]
  const stepEnv = environmentFor(step, process.env, readFile('.env'))
  return spawnSync(program, programArgs, { stdio: 'inherit', env: stepEnv }).status === 0
}

const published = readPublishedPaths(plan.target)
const failure = runDeploy(plan.steps, { rootDir: process.cwd(), published, run })
if (failure) fail(failure)
