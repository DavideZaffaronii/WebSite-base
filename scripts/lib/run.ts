import { spawnSync } from 'node:child_process'

/** Esegue Wrangler installato nel progetto, senza rete per banner e telemetria. */
export function runWrangler(args: string[]) {
  const result = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args], {
    encoding: 'utf8',
    env: { ...process.env, WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false' },
  })
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` }
}
