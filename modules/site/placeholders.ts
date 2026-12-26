/**
 * Segnaposto dei template legali (docs/legal-templates/) rimasti in ciò che si pubblica.
 *
 * Si cercano nel risultato del build e non nei sorgenti. Lì c'è tutto ciò che va online, comunque ci sia
 * arrivato: una pagina, un file di traduzioni, il testo di un'email, un file in public/. Ci sono le
 * pagine prerenderizzate, che sono file HTML, e quelle rese dal Worker, il cui testo sta nel pacchetto
 * del Worker. E non c'è docs/, dove i segnaposto devono restare.
 */
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * `[DA COMPLETARE: …]` e `[DA VERIFICARE: …]`, con il testo che segue finché sta sulla stessa riga. Tra
 * le due parole va bene qualunque spazio: un a capo messo da un editor, due spazi, uno spazio che non va a
 * capo incollato da un documento.
 */
const PLACEHOLDER = /\[DA\s+(?:COMPLETARE|VERIFICARE)\b[^\]\n\r<>"'`\\]{0,60}\]?/g
/** Mappe del codice: ripetono i sorgenti, commenti compresi, e non si pubblicano */
const NOT_PUBLISHED = /\.map$/
/** Più di così nasconderebbe il resto del messaggio */
const MAX_LISTED = 10

export interface PublishedPlaceholder {
  /** Com'è scritto, es. `[DA COMPLETARE: data]` */
  text: string
  /** File del risultato in cui compare, relativi alla sua cartella */
  files: string[]
}

export function findPublishedPlaceholders(outputDir: string): PublishedPlaceholder[] {
  const found = new Map<string, Set<string>>()
  for (const entry of readdirSync(outputDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || NOT_PUBLISHED.test(entry.name)) continue
    const file = join(entry.parentPath, entry.name)
    for (const [written] of readFileSync(file, 'utf8').matchAll(PLACEHOLDER)) {
      // Su una riga sola: è così che si legge nel messaggio, e che si conta una volta
      const text = written.replace(/\s+/g, ' ')
      const files = found.get(text) ?? new Set()
      found.set(text, files.add(relative(outputDir, file)))
    }
  }
  return [...found]
    .map(([text, files]) => ({ text, files: [...files].sort() }))
    .sort((a, b) => a.text.localeCompare(b.text))
}

/** Il problema da mostrare, `null` se nel risultato non c'è nessun segnaposto. */
export function describePublishedPlaceholders(
  found: readonly PublishedPlaceholder[],
): string | null {
  if (found.length === 0) return null
  const rest = found.length - MAX_LISTED
  const lines = found.slice(0, MAX_LISTED).map(({ text, files }) => {
    const others = files.length - 1
    return `    ${text} in ${files[0]}${others > 0 ? ` e in altri ${others}` : ''}`
  })
  return (
    'nel sito ci sono ancora segnaposto dei testi legali (docs/legal-templates/README.md):\n' +
    `${lines.join('\n')}\n${rest > 0 ? `    … e altri ${rest}\n` : ''}` +
    "    Qui sopra c'è il file del risultato; nei sorgenti si trovano con " +
    "`git grep -n -F '[DA ' -- app i18n server shared public`"
  )
}

interface Enforcement {
  outputDir: string
  /** `ALLOW_EXAMPLE_DATA=true`: il template stesso deve poter essere costruito */
  allow: boolean
  warn: (message: string) => void
}

/**
 * Ferma il build come gli altri dati di esempio. Qui il risultato esiste già: si cancella, così nessuno
 * può pubblicarlo per sbaglio.
 */
export function enforcePublishedPlaceholders({ outputDir, allow, warn }: Enforcement): void {
  const problem = describePublishedPlaceholders(findPublishedPlaceholders(outputDir))
  if (!problem) return
  if (allow) {
    warn(`Il sito non è ancora pubblicabile:\n  - ${problem}`)
    return
  }
  rmSync(outputDir, { recursive: true, force: true })
  throw new Error(
    `Build bloccato, il sito non è pubblicabile:\n  - ${problem}\n` +
      'Il risultato del build è stato cancellato. ' +
      'Solo per provare il template: ALLOW_EXAMPLE_DATA=true yarn build',
  )
}
