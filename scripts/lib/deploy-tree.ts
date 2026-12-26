/**
 * Cosa c'è nella cartella oltre a ciò che è in un commit. `yarn deploy` lo rifiuta: andrebbe online un
 * sito che nessuno può rifare né rileggere dalla storia, e nessuno saprebbe perché è diverso.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative } from 'node:path'

/** Cartelle da cui il build prende codice, testi e file da pubblicare */
const SOURCE_DIRS = [
  ...['app', 'i18n', 'layers', 'modules', 'public', 'server', 'shared', 'site'],
  // Le usano i moduli in modules/. Il resto di scripts/ non entra nel sito
  'scripts/lib',
]
/** Li scrive il sistema operativo appena si apre una cartella: il build non li legge */
const SYSTEM_FILES = /(?:^|\/)(?:\.DS_Store|Thumbs\.db)$/
/**
 * Tranne in `public/`, del progetto o di un layer: ciò che sta lì va online com'è, e un `.DS_Store`
 * elenca a chiunque lo chieda i nomi di ciò che la cartella contiene o ha contenuto
 */
const PUBLISHED_AS_IS = /(?:^|\/)public\//

/** Cartelle di configurazione: quella comune e quella con cui Nuxt può sostituire nuxt.config.ts */
const CONFIG_DIRS = ['.config', 'nuxt.config']

/**
 * File di configurazione che gli strumenti del build cercano da soli nella cartella del progetto. Trovati
 * registrando ogni file cercato da `yarn build`, con Nuxt 4.7 e Nitro 2.
 */
const CONFIG_FILES = [
  // Nuxt e Nitro, in qualunque formato (.ts, .js, .json, .yaml…)
  /^(?:nuxt|nitro)\.(?:config|schema)\./,
  /^\.(?:nitrorc|nuxtignore)$/,
  // Vite, e ciò che riscrive il CSS
  /^(?:vite|postcss|cssnano)\.config\./,
  /^\.cssnanorc/,
  /^\.?browsers?listrc$|^browsers?list(?:-stats\.json)?$/,
  // Letto da @nuxtjs/robots
  /^robots\.txt$/,
  // Letti prima di wrangler.jsonc
  /^wrangler\.(?:json|toml)$/,
]

/**
 * `.nuxtrc` è configurazione come nuxt.config.ts, ma lo scrive anche Nuxt: con `yarn test` ci annota la
 * versione di un modulo (`setups.…`). Quelle righe, e le preferenze personali di chi usa il computer, non
 * cambiano il sito, e un commento nemmeno (per rc9 è un nome che nessuno legge); ogni altra riga sì.
 */
const NUXTRC = '.nuxtrc'
const HARMLESS_KEYS = /^(?:(?:setups|telemetry|updateCheck|tools)(?:\.|$)|[#;])/

/** I nomi delle impostazioni di un `.nuxtrc` che cambiano il build. Stessa lettura di rc9, che usa Nuxt */
export function nuxtrcSettings(text: string): string[] {
  return text.split(/\r?\n|\r/).flatMap((line) => {
    const key = /^\s*([^\s=]+)\s*=/.exec(line)?.[1]
    return key && !HARMLESS_KEYS.test(key) ? [key] : []
  })
}

export interface TreeState {
  /** Righe di `git status --porcelain`: due lettere, uno spazio, il percorso */
  changes: readonly string[]
  /** File che git ha l'ordine di considerare sempre invariati, anche se non lo sono */
  hidden: readonly string[]
  /** File ignorati da .gitignore, senza il contenuto delle cartelle ignorate per intero */
  ignored: readonly string[]
  /** Collegamenti in un commit che portano a file che non lo sono */
  links: readonly string[]
  /** Contenuto di ogni `.nuxtrc` che Nuxt legge: quello del progetto e quelli dell'utente */
  nuxtrc: Readonly<Record<string, string>>
}

/** Più di così nasconderebbe il resto del messaggio */
const MAX_LISTED = 20

function listed(title: string, items: readonly string[], remedy: string): string[] {
  if (items.length === 0) return []
  const rest = items.length - MAX_LISTED
  return [
    [
      `${title}:`,
      ...items.slice(0, MAX_LISTED).map((item) => `- ${item}`),
      ...(rest > 0 ? [`- … e altri ${rest}`] : []),
      `  ${remedy}`,
    ].join('\n'),
  ]
}

const isBuildInput = (path: string) =>
  (!SYSTEM_FILES.test(path) || PUBLISHED_AS_IS.test(path)) &&
  // Anche la cartella stessa: così git nomina un collegamento a una cartella che sta altrove
  ([...SOURCE_DIRS, ...CONFIG_DIRS].some((dir) => path === dir || path.startsWith(`${dir}/`)) ||
    CONFIG_FILES.some((pattern) => pattern.test(path)))

/**
 * Perché da questa cartella non si può pubblicare, `null` se contiene solo ciò che è nei commit.
 * `state` è `null` se git non ha saputo rispondere.
 */
export function findTreeRefusal(state: TreeState | null): string | null {
  if (!state) {
    return (
      'Non pubblico nulla: git non sa dire se questa cartella corrisponde a un commit. ' +
      'Controlla che git sia installato e che `git status` qui funzioni, poi riprova.'
    )
  }
  const { changes, hidden, ignored, links, nuxtrc } = state
  const untracked = changes.filter((line) => line.startsWith('??')).map((line) => line.slice(3))
  const modified = changes.filter((line) => !line.startsWith('??')).map((line) => line.slice(3))
  const settings = Object.entries(nuxtrc).flatMap(([file, text]) => {
    const names = nuxtrcSettings(text)
    return names.length > 0 ? [`${file}: ${names.join(', ')}`] : []
  })
  const problems = [
    ...listed(
      'Modifiche non ancora in un commit',
      modified,
      'Fai un commit, oppure mettile da parte con `git stash`.',
    ),
    ...listed(
      'File che git non conosce',
      untracked,
      'Aggiungili a un commit, eliminali, oppure mettili da parte con `git stash -u`.',
    ),
    ...listed(
      'File di cui git non guarda più le modifiche',
      hidden,
      // Due comandi: scritte insieme, git esegue solo la prima delle due opzioni
      'Per ognuno: `git update-index --no-assume-unchanged <file>` e poi ' +
        '`git update-index --no-skip-worktree <file>`.',
    ),
    ...listed(
      'File ignorati da git che cambiano ciò che si costruisce',
      ignored.filter(isBuildInput),
      'Eliminali o spostali fuori dal progetto. Se servono al sito, toglili da .gitignore e fai un commit.',
    ),
    ...listed(
      'Collegamenti verso file che non sono in un commit',
      links,
      'Al posto di ognuno metti una copia di ciò a cui porta, e fai un commit.',
    ),
    ...listed(
      'Impostazioni in un file .nuxtrc, che Nuxt somma a nuxt.config.ts',
      settings,
      'Cancella quelle righe. Se servono al sito, scrivile in nuxt.config.ts.',
    ),
  ]
  if (problems.length === 0) return null
  return (
    'Non pubblico nulla: andrebbe online qualcosa che non è in nessun commit.\n' +
    `${problems.join('\n')}\nPoi riprova.`
  )
}

/** Senza le variabili `GIT_…`, che indicherebbero un altro repository */
const gitEnv = () =>
  Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))

function git(rootDir: string, args: readonly string[]): string[] | null {
  const { status, stdout } = spawnSync('git', args, {
    cwd: rootDir,
    encoding: 'utf8',
    env: gitEnv(),
    maxBuffer: 64 * 1024 * 1024,
  })
  return status === 0 ? stdout.split('\0').filter(Boolean) : null
}

type Env = Readonly<Record<string, string | undefined>>

/** La cartella e tutte quelle che la contengono */
const ancestors = (dir: string): string[] =>
  dirname(dir) === dir ? [dir] : [dir, ...ancestors(dirname(dir))]

/** Dove Nuxt cerca `.nuxtrc`, con il nome da mostrare */
function nuxtrcFiles(rootDir: string, env: Env): [label: string, path: string][] {
  const home = env.HOME || homedir()
  const config = env.XDG_CONFIG_HOME || join(home, '.config')
  const personal: [string, string][] = [
    [`~/${NUXTRC}`, join(home, NUXTRC)],
    [join(config, NUXTRC).replace(home, '~'), join(config, NUXTRC)],
  ]
  // Nuxt legge anche quello del "workspace": la cartella superiore più vicina con `.git/config`, o con i
  // file di alcuni strumenti. Da un worktree è il repository da cui nasce. Si guardano tutte
  const above = ancestors(rootDir)
    .map((dir): [string, string] => [relative(rootDir, join(dir, NUXTRC)), join(dir, NUXTRC)])
    .filter(([, path]) => !personal.some(([, known]) => known === path))
  return [...above, ...personal]
}

/** Le dipendenze non si controllano: le fissa yarn.lock, e si reinstallano con `yarn install --immutable` */
const DEPENDENCIES = 'node_modules'

const isInside = (dir: string, path: string) => path === dir || path.startsWith(`${dir}/`)

/**
 * Di un collegamento git registra solo dove porta: ciò che il build trova lì può non essere in nessun
 * commit, perché sta fuori dal progetto o perché git lo ignora. Si guardano tutti i collegamenti che
 * sono in un commit; non quelli che si incontrano seguendone uno.
 */
function foreignLinks(rootDir: string): string[] | null {
  const tracked = git(rootDir, ['ls-files', '--stage', '-z'])
  if (!tracked) return null
  // Ogni voce: modo, oggetto e stadio, una tabulazione, il percorso. 120000 è un collegamento.
  // Contano tutti, ovunque siano: anche wrangler.jsonc e package.json possono esserlo
  const links = tracked
    .filter((entry) => entry.startsWith('120000 '))
    .map((entry) => entry.slice(entry.indexOf('\t') + 1))
  const root = realpathSync(rootDir)
  const outside: string[] = []
  const inside: [link: string, target: string][] = []
  for (const link of links) {
    let target: string
    try {
      target = relative(root, realpathSync(join(rootDir, link)))
    } catch {
      // Non porta a nulla: il build non ha niente da leggere
      continue
    }
    if (target.startsWith('..') || isAbsolute(target)) outside.push(link)
    else if (!isInside(DEPENDENCIES, target)) inside.push([link, target || '.'])
  }
  if (inside.length === 0) return outside
  // I nomi vanno presi alla lettera: `[1]` o `*` in un percorso per git sarebbero un modello
  const paths = ['--', ...new Set(inside.map(([, target]) => target))]
  const known = git(rootDir, ['--literal-pathspecs', 'ls-files', '-z', ...paths])
  const unknown = git(rootDir, [
    ...['--literal-pathspecs', 'ls-files', '--others', '--ignored', '--exclude-standard'],
    ...['--directory', '-z', ...paths],
  ])
  if (!known || !unknown) return null
  const within = (target: string, path: string) =>
    target === '.' || isInside(target, path.replace(/\/$/, ''))
  const uncommitted = inside.filter(
    ([link, target]) =>
      // Nessun file lì è in un commit, oppure tra quelli che ci sono ce n'è uno che git ignora
      !known.some((path) => within(target, path)) ||
      unknown.some(
        (path) =>
          (!SYSTEM_FILES.test(path) || PUBLISHED_AS_IS.test(`${link}/`)) &&
          !isInside(DEPENDENCIES, path) &&
          within(target, path),
      ),
  )
  return [...outside, ...uncommitted.map(([link]) => link)].sort()
}

/** `null` se non è un repository git, o se git non c'è: non si può sapere cosa andrebbe online */
export function readTreeState(rootDir: string, env: Env = process.env): TreeState | null {
  // Le opzioni esplicite vincono sulla configurazione di chi usa il computer (es. showUntrackedFiles)
  const changes = git(rootDir, [
    ...['status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=none'],
    // Un file rinominato sarebbe un elemento in più, senza le due lettere
    '--no-renames',
  ])
  const flags = git(rootDir, ['ls-files', '-v', '-z'])
  const ignoredFiles = ['ls-files', '--others', '--ignored', '--exclude-standard', '-z']
  const topLevel = git(rootDir, [...ignoredFiles, '--directory'])
  // A parte e file per file: una cartella ignorata lì dentro comparirebbe con il solo nome
  const sources = git(rootDir, [...ignoredFiles, '--', ...SOURCE_DIRS, ...CONFIG_DIRS])
  const links = foreignLinks(rootDir)
  if (!changes || !flags || !topLevel || !sources || !links) return null
  return {
    changes,
    links,
    // Minuscola: assume-unchanged. S: skip-worktree
    hidden: flags.filter((line) => /^[a-zS] /.test(line)).map((line) => line.slice(2)),
    ignored: [...new Set([...topLevel.filter((path) => !path.endsWith('/')), ...sources])],
    nuxtrc: Object.fromEntries(
      nuxtrcFiles(rootDir, env)
        .filter(([, path]) => existsSync(path))
        .map(([label, path]) => [label, readFileSync(path, 'utf8')]),
    ),
  }
}
