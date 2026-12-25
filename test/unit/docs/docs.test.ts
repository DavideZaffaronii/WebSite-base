import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { companySchema } from '../../../shared/site/company-schema.ts'
import { site } from '../../../site/site.ts'

const root = resolve('.')
const templates = join(root, 'docs/legal-templates')

const markdownIn = (directory: string) =>
  readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.md'))
    .map((file) => join(directory, file))

const read = (file: string) => readFileSync(file, 'utf8')
const documents = [
  join(root, 'README.md'),
  join(root, 'AGENTS.md'),
  ...markdownIn(join(root, 'docs')),
]

/** Toglie i blocchi di codice, dove `#` e `[]()` non sono titoli né collegamenti. */
const withoutCode = (text: string) =>
  text
    .replace(/^ *```[\s\S]*?^ *```/gm, '')
    .replace(/`[^`\n]*`/g, (code) => code.replace(/[[\]]/g, ''))

/** Àncore create da GitHub per i titoli. */
const anchorsOf = (file: string) =>
  [...withoutCode(read(file)).matchAll(/^#{1,6} (.+)$/gm)].map(([, title = '']) =>
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s/g, '-'),
  )

describe('documentazione', () => {
  it.each(documents.map((file) => [relative(root, file), file]))(
    '%s: i collegamenti interni funzionano',
    (_, file) => {
      const broken = [...withoutCode(read(file)).matchAll(/\]\(([^)\s]+)\)/g)]
        .map(([, target = '']) => target)
        .filter((target) => !/^(https?|mailto|tel):/.test(target))
        .filter((target) => {
          const [path, anchor] = target.split('#')
          const destination = path ? resolve(dirname(file), path) : file
          if (!existsSync(destination)) return true
          return anchor ? !anchorsOf(destination).includes(anchor) : false
        })
      expect(broken).toEqual([])
    },
  )

  it('il passo a cui rimanda un valore rifiutato dice cosa fare se il sito è già online', () => {
    // `yarn lint` rifiuta un bucket della base con "scegline uno… (docs/DEPLOY.md, passo 2)". Chi ha già
    // le immagini lì e cambia solo il nome le lascia nel bucket vecchio
    const leftovers = read(join(root, 'scripts/lib/template-values.ts'))
    expect(leftovers).toContain('(docs/DEPLOY.md, passo 2)')
    const step = /^## 2\. [\s\S]*?(?=^## 3\. )/m.exec(read(join(root, 'docs/DEPLOY.md')))?.[0]
    expect(step).toContain('](BASE-COMUNE.md#un-progetto-online-con-un-bucket-della-base)')
  })

  it('i comandi si possono incollare in zsh, che non riconosce i commenti', () => {
    // Senza `interactivecomments`, spento su macOS, un commento in coda diventa un argomento del
    // comando. Su una riga sua dà solo un errore, ma con un apostrofo la shell aspetta che si chiuda
    const comments = documents.flatMap((file) =>
      // Tutti i blocchi, anche gli altri linguaggi: saltandone uno, la sua fine sembrerebbe un inizio
      [...read(file).matchAll(/^ *```(\w*)\n([\s\S]*?)^ *```/gm)]
        .filter(([, language = '']) => ['', 'sh', 'bash', 'zsh', 'shell'].includes(language))
        .flatMap(([, , code = '']) => code.split('\n'))
        .filter((line) => {
          const unquoted = line.replace(/'[^']*'|"[^"]*"/g, '')
          return /\S\s+#/.test(unquoted) || (/^\s*#/.test(line) && /['"`]/.test(line))
        })
        .map((line) => `${relative(root, file)}: ${line.trim()}`),
    )
    expect(comments).toEqual([])
  })

  it('i segreti si inseriscono sempre indicando l’ambiente', () => {
    const commands = documents.flatMap((file) =>
      [...read(file).matchAll(/wrangler secret (?:put|delete|bulk) [^\n`]+/g)].map(
        ([line]) => line,
      ),
    )
    expect(commands.length).toBeGreaterThan(0)
    expect(commands.filter((command) => !command.includes('--env '))).toEqual([])
  })
})

describe('tabelle delle dipendenze: base (BASE-COMUNE.md) e progetto (DIPENDENZE-PROGETTO.md)', () => {
  const manifest = JSON.parse(read(join(root, 'package.json'))) as {
    dependencies: Record<string, string>
    devDependencies: Record<string, string>
  }
  const installed = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }).sort()
  const section = read(join(root, 'docs/BASE-COMUNE.md')).split('## Dipendenze e licenze')[1] ?? ''
  const rowsOf = (text: string) =>
    [...text.matchAll(/^\| `([^`]+)` +\| ([^|]+) \|/gm)].map(
      ([, name = '', license = '']) => [name, license.trim()] as const,
    )
  const documented = [
    ...rowsOf(section),
    ...rowsOf(read(join(root, 'docs/DIPENDENZE-PROGETTO.md'))),
  ]

  it('elenca tutte e sole le dipendenze di package.json', () => {
    expect(installed.length).toBeGreaterThan(0)
    // Un pacchetto in entrambe le tabelle comparirebbe due volte
    expect(documented.map(([name]) => name).sort()).toEqual(installed)
  })

  it('riporta la licenza dichiarata dal pacchetto installato', () => {
    const declared = installed.map((name) => {
      const { license } = JSON.parse(read(join(root, 'node_modules', name, 'package.json'))) as {
        license?: string
      }
      return [name, license]
    })
    expect(documented.toSorted()).toEqual(declared.sort())
  })

  it('dichiara la licenza LGPL di libvips, usata da sharp solo in sviluppo', () => {
    expect(section).toMatch(/libvips[^\n]+LGPL-3\.0-or-later/)
    expect(manifest.devDependencies).toHaveProperty('sharp')
    expect(manifest.dependencies).not.toHaveProperty('sharp')
  })
})

describe('template legali', () => {
  const filesOf = (locale: string) =>
    markdownIn(join(templates, locale))
      .map((file) => relative(join(templates, locale), file))
      .sort()
  const placeholdersOf = (file: string) =>
    [...read(file).matchAll(/\{\{([^}]+)\}\}/g)].map(([, field = '']) => field)
  const notesOf = (file: string) =>
    read(file).match(/\[DA (COMPLETARE|VERIFICARE): [^\]]+\]/g) ?? []

  /** Vero se il percorso (es. `sedeLegale.via`) esiste nello schema, anche per i campi opzionali. */
  function existsInCompany(field: string) {
    let schema: unknown = companySchema
    for (const key of field.split('.')) {
      while (schema && typeof schema === 'object' && !('shape' in schema)) {
        const { def } = schema as { def?: { innerType?: unknown; in?: unknown } }
        schema = def?.innerType ?? def?.in
      }
      schema = (schema as { shape?: Record<string, unknown> } | undefined)?.shape?.[key]
      if (!schema) return false
    }
    return true
  }

  it('il controllo dei campi riconosce quelli inesistenti', () => {
    expect(existsInCompany('sedeLegale.via')).toBe(true)
    expect(existsInCompany('dpo.email')).toBe(true)
    expect(existsInCompany('sedeLegale.citta')).toBe(false)
    expect(existsInCompany('nome')).toBe(false)
  })

  it('italiano e inglese hanno gli stessi file', () => {
    expect(filesOf('it').length).toBeGreaterThan(0)
    expect(filesOf('en')).toEqual(filesOf('it'))
  })

  it.each(filesOf('it'))('%s: segnaposto validi e uguali nelle due lingue', (file) => {
    const italian = join(templates, 'it', file)
    const english = join(templates, 'en', file)
    const unknown = placeholdersOf(italian).filter((field) =>
      field.startsWith('site.') ? !(field.slice(5) in site) : !existsInCompany(field),
    )
    expect(unknown).toEqual([])
    expect(placeholdersOf(english).sort()).toEqual(placeholdersOf(italian).sort())
    expect(notesOf(english)).toEqual(notesOf(italian))
  })
})
