import { spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** Esegue il vero `nuxt build`, in cartelle separate per non toccare quelle normali. */
function build() {
  const env: Record<string, string | undefined> = {
    ...process.env,
    BUILD_VARIANT: 'blocked',
  }
  delete env.ALLOW_EXAMPLE_DATA
  // Variabili di Vitest: farebbero credere a Nuxt di essere in un test
  delete env.VITEST
  delete env.TEST
  env.NODE_ENV = 'production'
  return spawnSync(process.execPath, ['node_modules/nuxt/bin/nuxt.mjs', 'build'], {
    env,
    encoding: 'utf8',
  })
}

describe('yarn build senza ALLOW_EXAMPLE_DATA', () => {
  it('fallisce con un messaggio chiaro e non produce output', { timeout: 60_000 }, () => {
    const result = build()
    const output = result.stdout + result.stderr
    rmSync('.nuxt-blocked', { recursive: true, force: true })

    expect(result.status).not.toBe(0)
    expect(output).toContain('Build bloccato')
    expect(output).toContain('dati di esempio')
    expect(output).toContain('/it/privacy (privacy)')
    expect(existsSync('.output-blocked')).toBe(false)
  })
})
