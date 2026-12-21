/** Verifica che il messaggio di commit segua i Conventional Commits. */
import { readFileSync } from 'node:fs'

const file = process.argv[2]
if (!file) throw new Error('Percorso del messaggio di commit mancante')

const subject = readFileSync(file, 'utf8').split('\n')[0] ?? ''
const pattern =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([\w./-]+\))?!?: \S.*$/

if (!pattern.test(subject) && !/^(Merge|Revert|fixup!|squash!) ?/.test(subject)) {
  console.error(`Messaggio non valido: "${subject}"`)
  console.error('Usa i Conventional Commits, in inglese. Esempio: "feat: add contact form"')
  process.exit(1)
}
