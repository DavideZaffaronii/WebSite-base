/**
 * `yarn cf:check`: prova di deploy (`wrangler deploy --dry-run`) per ogni ambiente, senza account e
 * senza pubblicare nulla. Verifica anche i tipi dei binding e la dimensione del Worker.
 * Richiede un build già fatto.
 */
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { listEnvironments } from './lib/read-wrangler.ts'
import { runWrangler } from './lib/run.ts'
import { MAX_WORKER_KIB, readGzipSize } from './lib/worker-size.ts'

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

if (!existsSync('.output/server/index.mjs')) fail('Manca il build: esegui prima `yarn build`.')

const types = spawnSync(process.execPath, ['scripts/cf-types.ts', '--check'], { stdio: 'inherit' })
if (types.status !== 0) process.exit(1)

for (const env of listEnvironments()) {
  const { ok, output } = runWrangler([
    ...['deploy', '--dry-run', '--env', env],
    // Come in `yarn deploy` (scripts/lib/deploy.ts)
    ...['--config', 'wrangler.jsonc'],
  ])
  if (!ok) fail(`Dry-run fallito per l'ambiente ${env}:\n${output}`)
  // Un avviso qui (es. binding non ripetuto in un ambiente) diventa un guasto dopo il deploy
  if (/WARNING/.test(output)) fail(`Dry-run con avvisi per l'ambiente ${env}:\n${output}`)
  const size = readGzipSize(output)
  if (size === null) fail(`Dimensione del Worker non trovata nell'output di Wrangler:\n${output}`)
  if (size > MAX_WORKER_KIB) {
    fail(
      `Il Worker pesa ${size} KiB compressi: il margine massimo è ${MAX_WORKER_KIB} KiB ` +
        '(il piano gratuito di Cloudflare ne ammette 3072).',
    )
  }
  console.log(`${env}: dry-run riuscito, ${size} KiB compressi su ${MAX_WORKER_KIB}`)
}
