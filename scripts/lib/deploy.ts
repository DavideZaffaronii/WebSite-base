/** Cosa fa `yarn deploy`, deciso senza eseguire nulla: così si prova senza pubblicare. */
import { existsSync, rmSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parseEnv } from 'node:util'

const DEFAULT_ENV = 'production'

/**
 * Variabili che cambiano cosa costruisce `yarn build`, dove lo scrive o quali controlli fa. Nessuna
 * serve a pubblicare: la configurazione del sito sta in site/ e in wrangler.jsonc. Effetti verificati
 * confrontando gli output; le altre lette durante il build (CI, porte, TEST_HOOKS…) non lo cambiano.
 */
const BUILD_VARIABLES: Record<string, string> = {
  ALLOW_EXAMPLE_DATA:
    'fa saltare i controlli del build (dati di esempio, pagine legali, dominio delle immagini)',
  BUILD_VARIANT: 'scrive il build in un’altra cartella: andrebbe online quello precedente',
  SITE_DIR: 'usa la configurazione dei test al posto di site/',
  MEDIA_LOCAL: 'cerca le immagini sul Worker, dove non ci sono',
  TEST: 'costruisce in modalità di prova',
  VITEST: 'insieme a TEST fa saltare i controlli del build',
  DEBUG: 'aggiunge al sito il codice di diagnosi',
  SERVER_PRESET: 'costruisce per un altro servizio, non per Cloudflare',
}
/** Nuxt, Nitro e Wrangler le leggono da soli: es. NUXT_SITE_URL cambia il dominio, NITRO_PRESET il servizio */
const BUILD_PREFIXES = /^(?:NUXT_|NITRO_|WRANGLER_BUILD_)/
/** Hanno uno di quei prefissi ma non riguardano il risultato */
const HARMLESS = ['NUXT_TELEMETRY_DISABLED', 'NUXT_IGNORE_UPDATE_CHECK']

/**
 * Vercel e Netlify le impostano nei loro build di anteprima, e nuxt-site-config le crede anche qui: il
 * sito andrebbe online con un robots.txt che vieta tutto e `noindex` su ogni pagina statica. Contano
 * solo con questi valori; le altre variabili di quei servizi (URL, SITE_NAME…) perdono contro site/.
 */
const PREVIEW_EFFECT = 'costruisce un’anteprima, che i motori di ricerca non possono leggere'
const NETLIFY_PREVIEWS = ['deploy-preview', 'branch-deploy']

function marksPreview(name: string, value: string, env: Env): boolean {
  if (name === 'VERCEL_ENV') return value === 'preview'
  return name === 'CONTEXT' && env.NETLIFY === 'true' && NETLIFY_PREVIEWS.includes(value)
}

/**
 * Variabili che cambiano dove, o con che nome, pubblica `wrangler deploy`: vincono su wrangler.jsonc e
 * Wrangler al massimo avvisa. Cercate nel codice di Wrangler 4.176, perché alcune non sono documentate.
 *
 * Restano ammesse, perché non spostano il sito:
 * - CLOUDFLARE_ENV: `yarn deploy` passa sempre `--env`, che vince;
 * - CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_AUTH_PROFILE e le credenziali: sono il modo previsto per scegliere
 *   l'account. Su un account sbagliato il Worker non esiste e non ha i segreti di `secrets.required`:
 *   Wrangler si ferma prima di crearlo;
 * - WRANGLER_CI_MATCH_TAG può solo fermare il deploy; WORKERS_CI_BRANCH e
 *   WRANGLER_CI_GENERATE_PREVIEW_ALIAS valgono per `wrangler versions upload`.
 * Il percorso della configurazione non si può cambiare: `--config` è sempre esplicito.
 */
const DESTINATION_VARIABLES: Record<string, string> = {
  WRANGLER_CI_OVERRIDE_NAME: 'pubblica su un Worker con un altro nome, invece di quello del sito',
  CLOUDFLARE_API_BASE_URL: 'manda il sito e le credenziali a un altro server',
  CF_API_BASE_URL: 'manda il sito e le credenziali a un altro server',
  WRANGLER_API_ENVIRONMENT: 'può pubblicare nell’ambiente di prova interno di Cloudflare',
  CLOUDFLARE_COMPLIANCE_REGION: 'può pubblicare in un’altra rete di Cloudflare (FedRAMP)',
  CLOUDFLARE_API_HEADERS: 'può sostituire le credenziali, e quindi l’account',
  WRANGLER_AUTH_DOMAIN: 'chiede l’accesso a un altro server',
  WRANGLER_AUTH_URL: 'chiede l’accesso a un altro server',
  WRANGLER_TOKEN_URL: 'chiede l’accesso a un altro server',
}

/** Variabili presenti che impediscono di pubblicare, con il motivo. */
function findRefusedVariables(env: Env): [name: string, effect: string][] {
  return Object.entries(env).flatMap(([name, value]): [string, string][] => {
    if (value === undefined || HARMLESS.includes(name)) return []
    // Anche vuota: con WRANGLER_CI_OVERRIDE_NAME= Wrangler usa davvero un nome vuoto
    const destination = DESTINATION_VARIABLES[name]
    if (destination) return [[name, destination]]
    // Anche vuota: Nuxt la userebbe al posto del valore in nuxt.config.ts
    if (BUILD_PREFIXES.test(name)) return [[name, 'sostituisce una parte della configurazione']]
    if (name === 'NODE_ENV' && value === 'test') return [[name, 'costruisce in modalità di prova']]
    if (marksPreview(name, value, env)) return [[name, PREVIEW_EFFECT]]
    const effect = BUILD_VARIABLES[name]
    return value && effect ? [[name, effect]] : []
  })
}

type Env = Readonly<Record<string, string | undefined>>

/**
 * Dove dotenv, con cui `nuxt build` legge .env, può cominciare a leggere una variabile: a inizio riga,
 * dopo spazi (il BOM lo è) e `export`, un nome seguito da `=` o da `: `. Stessa regola di dotenv 17
 * fino al nome, senza guardare il valore.
 */
const DOTENV_NAME = /^\s*(?:export\s+)?([\w.-]+)(?:\s*=|:\s)/gm
/** Al posto del valore di una variabile che in .env c'è, ma che qui risulta vuota o non si legge */
const SET = '?'

/**
 * Variabili di un file .env, per il controllo qui sopra. I valori li legge `parseEnv` di Node, che però
 * salta forme che `nuxt build` accetta: file con il BOM, a capo di solo `\r`, `NOME: valore`, valore
 * sulla riga dopo. Per non lasciarne passare nessuna i nomi si cercano a parte: ne esce qualcuno in
 * più (una riga dentro un valore su più righe), mai uno in meno. Quindi in un file .env una
 * variabile che cambia il build fa rifiutare anche se vuota.
 */
export function readDotenv(text: string): Record<string, string> {
  const values: Record<string, string | undefined> = { ...parseEnv(text) }
  const names = [...text.matchAll(DOTENV_NAME)].map(([, name]) => name!)
  return Object.fromEntries(
    [...Object.keys(values), ...names].map((name) => [name, values[name] || SET]),
  )
}

/** Ambiente chiesto sulla riga di comando, `null` se gli argomenti non si capiscono */
function parseTarget(args: readonly string[]): string | null {
  const [first, ...rest] = args
  if (first === undefined) return DEFAULT_ENV
  if (first === '--env' && rest.length === 1) return rest[0]!
  if (first.startsWith('--env=') && rest.length === 0) return first.slice('--env='.length)
  return null
}

/**
 * Yarn lo legge da solo e ne passa le variabili a ogni comando che avvia, quindi anche a `yarn build`
 * lanciato da qui. Se lo script è partito con `yarn deploy` sono già nella shell; avviato in un altro
 * modo (`node scripts/deploy.ts`) no, e arriverebbero al build senza essere viste.
 */
export const YARN_FILE = '.env.yarn'

/**
 * File da cui `yarn deploy` riceve variabili oltre che dalla shell: `nuxt build` legge solo .env,
 * `wrangler deploy` anche gli altri, compresi quelli dell'ambiente su cui si pubblica.
 */
function dotenvFiles(args: readonly string[]): string[] {
  const target = parseTarget(args)
  const ofTarget = target ? [`.env.${target}`, `.env.${target}.local`] : []
  return [YARN_FILE, '.env', '.env.local', ...ofTarget]
}

/**
 * Tutte le variabili che il build e Wrangler possono ricevere. La shell vince sui file, tranne quando
 * la variabile lì è vuota: Wrangler allora usa quella del file. Su tutto vince .env.yarn, perché Yarn
 * mette le sue variabili al posto di quelle della shell.
 */
export function collectVariables(
  args: readonly string[],
  shell: Env,
  readFile: (name: string) => string | undefined,
): Env {
  const read = (name: string) => readDotenv(readFile(name) ?? '')
  // .env per ultimo: è quello di `nuxt build`, per cui contano anche i valori
  const files = dotenvFiles(args).toReversed().map(read)
  const merged: Record<string, string | undefined> = Object.assign({}, ...files)
  for (const [name, value] of Object.entries(shell)) {
    if (value || !(name in merged)) merged[name] = value
  }
  return Object.assign(merged, read(YARN_FILE))
}

export type Step = [command: string, ...args: string[]]

/**
 * Servono solo a Wrangler (credenziali, account, preferenze) o a `yarn media:sync` (`R2_…`). Durante il
 * build gira il codice di ogni dipendenza: se il token del deploy fosse lì, a una compromessa basterebbe
 * leggerlo per pubblicare al posto nostro.
 */
const PUBLISHING_VARIABLES = /^(?:CLOUDFLARE_|CF_|WRANGLER_|R2_)/

/**
 * Con `injectEnvironmentFiles`, in un `.yarnrc.yml` o in questa variabile, Yarn legge altri file oltre a
 * `.env.yarn`, per esempio `.env.local`: ne ridarebbe le variabili a `yarn build`, token compreso, dopo
 * che qui sono state tolte. Al build si rimette quindi il valore predefinito di Yarn, e la variabile vince
 * su ogni `.yarnrc.yml`: resta solo `.env.yarn`, che viene controllato.
 */
const YARN_FILES_VARIABLE = 'YARN_INJECT_ENVIRONMENT_FILES'

/**
 * Ambiente di un passo: Wrangler riceve quello della shell, ogni altro comando lo stesso senza le
 * variabili per pubblicare. Quelle scritte in .env restano, ma vuote: tolte, `nuxt build` le leggerebbe
 * dal file, che invece non sostituisce una variabile già presente, anche se vuota.
 */
export function environmentFor([command]: Step, shell: Env, dotenv = ''): Env {
  if (command === 'wrangler') return shell
  const kept = Object.entries(shell).filter(([name]) => !PUBLISHING_VARIABLES.test(name))
  const inFile = Object.keys(readDotenv(dotenv)).filter((name) => PUBLISHING_VARIABLES.test(name))
  return Object.fromEntries([
    ...kept,
    ...inFile.map((name) => [name, '']),
    [YARN_FILES_VARIABLE, `${YARN_FILE}?`],
  ])
}

/**
 * Perché `.env.yarn` impedisce di pubblicare, `null` se va bene. Yarn ne passa le variabili a ogni
 * comando, al posto di quelle ricevute: da lì il token arriverebbe al build qualunque cosa si faccia.
 */
export function findYarnFileRefusal(text: string): string | null {
  const names = Object.keys(readDotenv(text)).filter((name) => PUBLISHING_VARIABLES.test(name))
  if (names.length === 0) return null
  return (
    `Non pubblico nulla: ${YARN_FILE} contiene variabili che servono solo a pubblicare, e Yarn le ` +
    `passerebbe anche a \`yarn build\`, dove gira il codice di ogni dipendenza.\n` +
    `${names.map((name) => `- ${name}`).join('\n')}\n` +
    `Spostale nella shell, oppure in .env.local, che legge solo Wrangler, e riprova.`
  )
}

export type DeployPlan =
  { ok: false; message: string } | { ok: true; target: string; steps: Step[] }

const refuse = (message: string): DeployPlan => ({ ok: false, message })

/** Perché le variabili presenti impediscono di pubblicare, `null` se non ce n'è nessuna. */
export function findRefusal(args: readonly string[], env: Env): string | null {
  const variables = findRefusedVariables(env)
  if (variables.length === 0) return null
  const fixes = variables.map(([name, effect]) => `- ${name}: ${effect}\n    unset ${name}`)
  return (
    'Non pubblico nulla: in questa shell, o in un file .env, ci sono variabili che cambiano cosa si ' +
    `costruisce o dove si pubblica.\n${fixes.join('\n')}\n` +
    `Toglile e riprova. Se una è in un file (${dotenvFiles(args).join(', ')}), cancella la riga.`
  )
}

/**
 * Passi da eseguire, oppure il motivo del rifiuto. Il controllo sulle variabili viene per primo e
 * vale per ogni ambiente: anche l'anteprima è su Internet, invia email vere e raccoglie i dati di chi
 * scrive, quindi le servono dati aziendali e pagine legali veri.
 */
export function planDeploy(
  args: readonly string[],
  env: Env,
  environments: readonly string[],
): DeployPlan {
  const refusal = findRefusal(args, env)
  if (refusal) return refuse(refusal)
  const usage = `Uso: yarn deploy [--env <${environments.join('|')}>]`
  const target = parseTarget(args)
  if (target === null) return refuse(`Argomenti non riconosciuti: ${args.join(' ')}\n${usage}`)

  if (!environments.includes(target)) {
    return refuse(
      `L'ambiente "${target}" non è in wrangler.jsonc. Ambienti: ${environments.join(', ')}\n${usage}`,
    )
  }
  return {
    ok: true,
    target,
    steps: [
      ['yarn', 'build'],
      // Sempre con --env: senza, Wrangler pubblicherebbe la configurazione locale di primo livello
      // --config: altrimenti un `.wrangler/deploy/config.json` rimasto da un altro strumento farebbe
      // pubblicare la configurazione che indica, senza badare all'ambiente
      ['wrangler', 'deploy', '--env', target, '--config', 'wrangler.jsonc'],
    ],
  }
}

/** Cosa dire se un passo fallisce. Solo il build garantisce che non sia andato online nulla. */
export function failureMessage(step: Step): string {
  const failed = `\`${step.join(' ')}\` non riuscito`
  return step[0] === 'wrangler'
    ? `${failed}. Wrangler può essersi fermato a metà: prima di riprovare controlla qui sopra ` +
        'cosa ha già fatto e, nella dashboard di Cloudflare, quale versione del Worker è attiva.'
    : `${failed}: nulla è stato pubblicato.`
}

/** Cartella scritta da `yarn build` */
const BUILD_OUTPUT = '.output'

interface DeployContext {
  rootDir: string
  /** File e cartelle che Wrangler pubblica, da wrangler.jsonc: `main` e `assets.directory` */
  published: readonly string[]
  /** Esegue un passo e dice se è riuscito */
  run: (step: Step) => boolean
}

/**
 * Esegue i passi e restituisce il motivo se si ferma. L'output precedente si cancella prima del build:
 * così Wrangler può trovare solo quello appena costruito, e se il build scrive altrove non c'è nulla
 * da pubblicare per sbaglio.
 */
export function runDeploy(
  steps: readonly Step[],
  { rootDir, published, run }: DeployContext,
): string | null {
  const output = resolve(rootDir, BUILD_OUTPUT)
  rmSync(output, { recursive: true, force: true })
  for (const step of steps) {
    if (step[0] === 'wrangler') {
      const stale = published.filter(
        (path) =>
          !existsSync(join(rootDir, path)) || relative(output, join(rootDir, path))[0] === '.',
      )
      if (published.length === 0 || stale.length > 0) {
        return (
          `Il build non ha scritto in ${BUILD_OUTPUT}/ ciò che wrangler.jsonc pubblica ` +
          `(${stale.join(', ') || 'main e assets.directory mancano'}): nulla è stato pubblicato.`
        )
      }
    }
    if (!run(step)) return failureMessage(step)
  }
  return null
}
