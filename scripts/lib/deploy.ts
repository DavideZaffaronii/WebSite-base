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

/** Variabili presenti che impediscono di pubblicare, con il motivo. */
function findBuildVariables(env: Env): [name: string, effect: string][] {
  return Object.entries(env).flatMap(([name, value]): [string, string][] => {
    if (value === undefined || HARMLESS.includes(name)) return []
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
 * più (una riga dentro un valore su più righe), mai uno in meno. Quindi in .env una variabile che
 * cambia il build fa rifiutare anche se vuota.
 */
export function readDotenv(text: string): Record<string, string> {
  const values: Record<string, string | undefined> = { ...parseEnv(text) }
  const names = [...text.matchAll(DOTENV_NAME)].map(([, name]) => name!)
  return Object.fromEntries(
    [...Object.keys(values), ...names].map((name) => [name, values[name] || SET]),
  )
}

export type Step = [command: string, ...args: string[]]

export type DeployPlan =
  { ok: false; message: string } | { ok: true; target: string; steps: Step[] }

const refuse = (message: string): DeployPlan => ({ ok: false, message })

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
  const variables = findBuildVariables(env)
  if (variables.length > 0) {
    const fixes = variables.map(([name, effect]) => `- ${name}: ${effect}\n    unset ${name}`)
    return refuse(
      'Non pubblico nulla: in questa shell, o nel file .env, ci sono variabili che cambiano il ' +
        `build e servono solo a provare il sito in locale.\n${fixes.join('\n')}\n` +
        'Toglile e riprova. Se una è in .env, cancella la riga.',
    )
  }
  const usage = `Uso: yarn deploy [--env <${environments.join('|')}>]`
  const [first, ...rest] = args
  let target = DEFAULT_ENV
  if (first === '--env' && rest.length === 1) target = rest[0]!
  else if (first?.startsWith('--env=') && rest.length === 0) target = first.slice('--env='.length)
  else if (args.length > 0) return refuse(`Argomenti non riconosciuti: ${args.join(' ')}\n${usage}`)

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
