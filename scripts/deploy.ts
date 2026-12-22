/**
 * `yarn deploy`: costruisce il sito e lo pubblica, in produzione o con `--env preview` in anteprima.
 * Si rifiuta se nella shell è rimasta ALLOW_EXAMPLE_DATA: il build salterebbe i suoi controlli e
 * andrebbe online un sito con dati di esempio o senza pagine legali. Guida: docs/DEPLOY.md.
 */
import { spawnSync } from 'node:child_process'
import { planDeploy } from './lib/deploy.ts'

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

// Prima di leggere qualunque altra cosa: con la variabile impostata non parte nemmeno il build
const refusal = planDeploy([], process.env, ['production'])
if (!refusal.ok) fail(refusal.message)

const { listEnvironments } = await import('./lib/read-wrangler.ts')
const plan = planDeploy(process.argv.slice(2), process.env, listEnvironments())
if (!plan.ok) fail(plan.message)

for (const [command, ...args] of plan.steps) {
  const [program, programArgs] =
    command === 'wrangler'
      ? [process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args]]
      : [command, args]
  const { status } = spawnSync(program, programArgs, { stdio: 'inherit' })
  if (status !== 0)
    fail(`\`${[command, ...args].join(' ')}\` non riuscito: nulla è stato pubblicato.`)
}
