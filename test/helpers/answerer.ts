/**
 * Chi risponde a un indirizzo, letto dal build e mai dalla risposta: un test che lo deducesse da ciò
 * che riceve darebbe ragione anche a una risposta sbagliata. Lo stesso indirizzo cambia strada da un
 * progetto all'altro: una pagina che nella base crea il Worker, in un sito tutto statico è un file.
 */
import { existsSync, readFileSync } from 'node:fs'

/** `redirects`: una riga di `_redirects`, che Cloudflare esegue prima di cercare un file */
export type Answerer = 'worker' | 'file' | 'redirects'

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Lo stesso indirizzo si può scrivere in due modi: la sitemap dà `/it/caff%C3%A8`, il build crea
 * `it/caffè.html` e Cloudflare li tratta come la stessa pagina. Qui si confronta sempre la forma leggibile.
 */
function readable(path: string): string {
  try {
    return decodeURI(path)
  } catch {
    // Codifica non valida: non è il nome di nessun file
    return path
  }
}

/** Partenza di una riga: `*` vale qualsiasi testo, `:nome` una sola parte del percorso */
const sourcePattern = (source: string) =>
  new RegExp(
    `^${readable(source)
      .split(/(\*|:[a-z]\w*)/i)
      .map((part, index) => (index % 2 === 0 ? escapeRegExp(part) : part === '*' ? '.*' : '[^/]+'))
      .join('')}$`,
  )

/** `output`: cartella del build, es. `.output`. `address`: un indirizzo di pagina, senza `?` */
export function readAnswerer(output: string, address: string): Answerer {
  const path = readable(address)
  const redirects = `${output}/public/_redirects`
  const sources = existsSync(redirects)
    ? readFileSync(redirects, 'utf8')
        .split('\n')
        .map((line) => line.trim().split(/\s+/, 1)[0]!)
        .filter((source) => source && !source.startsWith('#'))
    : []
  if (sources.some((source) => sourcePattern(source).test(path))) return 'redirects'
  // `/it` può essere it.html o it/index.html, "/" solo index.html
  const files = path === '/' ? ['/index'] : [path, `${path}/index`]
  return files.some((file) => existsSync(`${output}/public${file}.html`)) ? 'file' : 'worker'
}

/**
 * Il `Cache-Control` che `routeRules` dichiara per un file, letto da `_headers`. Conta solo una regola
 * scritta per quel percorso: `/*` è della base, e un valore di cache lì sarebbe un difetto.
 */
export function readDeclaredCache(output: string, address: string): string | undefined {
  const path = readable(address)
  const rules = readFileSync(`${output}/public/_headers`, 'utf8').split(/\n(?=\S)/)
  const values = rules.flatMap((rule) => {
    const [source = '', ...lines] = rule.split('\n').map((line) => line.trim())
    if (source === '/*' || !sourcePattern(source).test(path)) return []
    return lines.flatMap((line) => /^cache-control:\s*(.+)$/i.exec(line)?.[1] ?? [])
  })
  return values.at(-1)
}
