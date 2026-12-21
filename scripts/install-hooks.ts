/**
 * Installa l'hook pre-commit (lefthook) dopo `yarn install`.
 * Fuori da un repository git (es. archivio scaricato) o in CI non c'è nulla da installare.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

if (process.env.CI || !existsSync('.git')) {
  console.log('[hooks] Nessun hook git da installare qui.')
} else {
  const result = spawnSync('lefthook', ['install'], { stdio: 'inherit' })
  process.exit(result.status ?? 1)
}
