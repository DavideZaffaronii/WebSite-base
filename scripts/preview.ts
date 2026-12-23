/**
 * `yarn preview`: esegue l'ultimo build sul Worker locale. Gli altri argomenti vanno a Wrangler.
 * Le aggiunte di un progetto vanno in scripts/preview-setup.ts.
 */
import { spawn } from 'node:child_process'
import { ports } from './lib/e2e-ports.ts'
import { previewArgs } from './lib/preview.ts'
import { previewSetup } from './preview-setup.ts'

const args = previewArgs(previewSetup, ports, process.argv.slice(2))
const wrangler = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args], {
  stdio: 'inherit',
})
// Ctrl+C arriva dal terminale anche a Wrangler, che si ferma da solo: qui basta aspettarlo
process.on('SIGINT', () => undefined)
process.on('SIGTERM', () => wrangler.kill('SIGTERM'))
wrangler.once('exit', (status) => (process.exitCode = status ?? 1))
