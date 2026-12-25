/** Verifica che il messaggio di commit segua i Conventional Commits. */
import { readFileSync } from 'node:fs'
import { isAcceptedMessage } from './lib/commit-message.ts'

const file = process.argv[2]
if (!file) throw new Error('Percorso del messaggio di commit mancante')

const message = readFileSync(file, 'utf8')
if (!isAcceptedMessage(message)) {
  console.error(`Messaggio non valido: "${message.split('\n')[0] ?? ''}"`)
  console.error('Usa i Conventional Commits, in inglese. Esempio: "feat: add contact form"')
  process.exit(1)
}
