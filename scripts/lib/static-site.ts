/**
 * Copia temporanea della base trasformata in un sito tutto statico, com'è il template dei siti vetrina.
 * `yarn test:e2e` ci ripete i test della base: uno che presume "questa risposta viene dal Worker" fallisce
 * qui, e non in una derivata.
 *
 * È una copia e non un altro build della stessa cartella perché così i test sono proprio gli stessi:
 * leggono `site/`, wrangler.jsonc e `.output` senza sapere nulla di questa prova.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { BASE_WORKER_NAME } from './template-values.ts'

/** Nome del progetto nella copia: diverso da quello della base, come in ogni derivata */
const COPY_WORKER_NAME = 'sito-statico-di-prova'

/**
 * Non si copiano: dipendenze (un collegamento), storia git, risultati dei build e file con segreti. La
 * copia si crea i propri segreti di sviluppo.
 */
const SKIPPED =
  /^(?:node_modules|media|\.git|\.wrangler|\.data|\.(?:nuxt|output)(?:-.*)?|\.(?:dev\.vars|env)(?:\..*)?)$/
const EXAMPLES = ['.dev.vars.example', '.env.example']

/** Modifiche ai file del progetto: le stesse che fa il template dei siti vetrina */
const CHANGES: [file: string, from: string, to: string][] = [
  ['site/site.ts', "rootPage: 'worker'", "rootPage: 'static'"],
  ['site/site.ts', `workerName: '${BASE_WORKER_NAME}'`, `workerName: '${COPY_WORKER_NAME}'`],
  ['wrangler.jsonc', '"not_found_handling": "none"', '"not_found_handling": "404-page"'],
]
const ADDITIONS: [source: string, destination: string][] = [
  ['test/fixtures/static-site/module.ts', 'modules/static-site/index.ts'],
  ['test/fixtures/static-site/static-site.spec.ts', 'test/e2e/api/static-site.spec.ts'],
]

/** Sostituisce un testo che deve esserci una volta sola: altrimenti la copia non sarebbe ciò che si crede. */
function replaceOnce(content: string, from: string, to: string, file: string): string {
  const parts = content.split(from)
  if (parts.length !== 2) {
    throw new Error(
      `${file}: "${from}" deve esserci una volta sola, ce ne sono ${parts.length - 1}. ` +
        'Aggiorna scripts/lib/static-site.ts',
    )
  }
  return parts.join(to)
}

/** Riempie `copy`, una cartella vuota. A prova finita la cancella chi l'ha creata. */
export function createStaticSite(rootDir: string, copy: string): void {
  for (const name of readdirSync(rootDir)) {
    if (SKIPPED.test(name) && !EXAMPLES.includes(name)) continue
    cpSync(join(rootDir, name), join(copy, name), { recursive: true })
  }
  symlinkSync(realpathSync(join(rootDir, 'node_modules')), join(copy, 'node_modules'), 'dir')
  for (const [file, from, to] of CHANGES) {
    const path = join(copy, file)
    writeFileSync(path, replaceOnce(readFileSync(path, 'utf8'), from, to, file))
  }
  for (const [source, destination] of ADDITIONS) {
    const path = join(copy, destination)
    if (existsSync(path)) throw new Error(`${destination} esiste già: la prova lo sostituirebbe`)
    mkdirSync(dirname(path), { recursive: true })
    cpSync(join(rootDir, source), path)
  }
}
