/**
 * `yarn setup:dev`: prepara `.dev.vars` per lo sviluppo e carica le immagini nel bucket locale.
 * Genera i segreti casuali senza mostrarli. Un file già esistente non viene mai modificato.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fillGeneratedValues, variableNames } from './lib/dev-vars.ts'

const TARGET = '.dev.vars'
const example = readFileSync('.dev.vars.example', 'utf8')

if (existsSync(TARGET)) {
  const existing = variableNames(readFileSync(TARGET, 'utf8'))
  const missing = variableNames(example).filter((name) => !existing.includes(name))
  console.log(`${TARGET} esiste già: lasciato com'è`)
  if (missing.length > 0) {
    console.warn(
      `Mancano: ${missing.join(', ')}. Aggiungili a mano, oppure elimina ${TARGET} e ripeti.`,
    )
  }
} else {
  // `wx`: se nel frattempo è stato creato, errore invece di sovrascrivere. 0600: solo l'utente
  writeFileSync(TARGET, fillGeneratedValues(example), { flag: 'wx', mode: 0o600 })
  console.log(`${TARGET} creato, con i segreti di sviluppo già generati`)
}

if (!process.argv.includes('--no-media')) {
  const source = existsSync('media') ? 'media' : 'test/fixtures/media'
  const seed = spawnSync(
    process.execPath,
    ['scripts/media-sync.ts', '--seed', '--source', source],
    { stdio: 'inherit' },
  )
  process.exitCode = seed.status ?? 1
}
