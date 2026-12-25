/**
 * `yarn test:e2e`: prepara tutto, esegue i test sull'output compilato e quelli nel browser, poi ferma
 * ciò che ha avviato. Servono solo `yarn install`, `yarn playwright install chromium` e Mailpit
 * installato sul computer.
 *
 * Le aggiunte di un progetto (variabili, finti servizi, dati) vanno in test/e2e/project-setup.ts.
 * Usa Mailpit se è già in ascolto, altrimenti lo avvia. Dati e log in .wrangler/e2e/.
 *
 *   yarn test:e2e --skip-build               riusa l'ultimo build
 *   yarn test:e2e test/e2e/contact.spec.ts   gli altri argomenti vanno a Playwright
 *
 * Solo nella base, e solo senza argomenti, ripete poi i test su una copia tutta statica
 * (scripts/lib/static-site.ts). `yarn test:e2e --static` esegue soltanto quella, con gli altri argomenti.
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { projectEnv } from '../site/env.ts'
import { site } from '../site/site.ts'
import { projectSetup } from '../test/e2e/project-setup.ts'
import { localUrl, ports } from './lib/e2e-ports.ts'
import { instanceVars, type E2eInstance } from './lib/e2e-setup.ts'
import { startFakeServices } from './lib/fake-services.ts'
import { invalidProjectVars, loadedVars } from './lib/project-env.ts'
import {
  isPortBusy,
  startProcess,
  stopProcesses,
  trackProcess,
  waitForUrl,
} from './lib/processes.ts'
import { readWranglerConfigs } from './lib/read-wrangler.ts'
import { createStaticSite } from './lib/static-site.ts'
import { BASE_WORKER_NAME } from './lib/template-values.ts'

const STATE_DIR = '.wrangler/e2e'
const VARIANT = 'variant'
const args = process.argv.slice(2)
const skipBuild = args.includes('--skip-build')
const onlyStatic = args.includes('--static')
const playwrightArgs = args.filter((arg) => !['--skip-build', '--static'].includes(arg))

/** Immagini dal Worker locale: valgono anche per un progetto con il dominio dei media già scelto */
const buildEnv = { ALLOW_EXAMPLE_DATA: 'true', MEDIA_LOCAL: 'true' }

async function run(title: string, command: string, commandArgs: string[], env = {}, cwd?: string) {
  console.log(`\n▶ ${title}`)
  // Mai spawnSync: fermerebbe anche i finti servizi, che girano in questo processo
  const child = spawn(command, commandArgs, {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, ...env },
    cwd,
    // Gruppo proprio: interrompendo i test si fermano anche i browser e il build
    detached: true,
  })
  trackProcess(child)
  const [status] = (await once(child, 'exit')) as [number | null]
  if (status !== 0) throw new Error(`${title}: non riuscito`)
}
const runNode = (title: string, nodeArgs: string[], env = {}) =>
  run(title, process.execPath, nodeArgs, env)

async function startMailpit() {
  const url = localUrl(ports.mailpitHttp)
  if (await isPortBusy(ports.mailpitHttp)) {
    const info = await fetch(`${url}/api/v1/info`).catch(() => null)
    if (info?.ok) return console.log(`Mailpit già in ascolto su ${url}`)
    throw new Error(`La porta ${ports.mailpitHttp} è occupata: imposta MAILPIT_HTTP_PORT`)
  }
  const mailpit = startProcess(
    'mailpit',
    ['--listen', `127.0.0.1:${ports.mailpitHttp}`, '--smtp', `127.0.0.1:${ports.mailpitSmtp}`],
    `${STATE_DIR}/mailpit.log`,
  )
  await waitForUrl(`${url}/api/v1/info`, mailpit, 10_000).catch(() => {
    throw new Error('Mailpit non si avvia: è installato? Istruzioni in README.md')
  })
}

interface Instance extends E2eInstance {
  output: string
  vars: Record<string, string>
}

const fakeServices = localUrl(ports.fakeServices)
const instances: Instance[] = [
  {
    name: 'main',
    output: '.output',
    env: '',
    vars: {
      TEST_HOOKS: 'true',
      TEST_DOH_URL: fakeServices,
      MAILPIT_URL: localUrl(ports.mailpitHttp),
    },
  },
  {
    name: 'variant',
    output: `.output-${VARIANT}`,
    env: '',
    vars: {
      TEST_HOOKS: 'true',
      TEST_DOH_URL: fakeServices,
      TEST_BREVO_URL: fakeServices,
      EMAIL_PROVIDER: 'brevo',
      BREVO_API_KEY: 'valore-finto-per-i-test',
    },
  },
  // Configurazione di produzione: qui gli agganci dei test non devono avere effetto
  {
    name: 'production',
    output: '.output',
    env: 'production',
    vars: { BREVO_API_KEY: 'valore-finto-per-i-test' },
  },
]

async function startWorker(instance: Instance) {
  const { name, output, env } = instance
  const vars = instanceVars(projectSetup, instance, fakeServices)
  const persistTo = `${STATE_DIR}/${name}`
  const logFile = `${STATE_DIR}/${name}.log`
  const worker = startProcess(
    process.execPath,
    [
      'node_modules/wrangler/bin/wrangler.js',
      'dev',
      `${output}/server/index.mjs`,
      ...['--assets', `${output}/public`],
      `--env=${env}`,
      ...['--ip', '127.0.0.1', '--port', String(ports[name])],
      ...['--inspector-port', String(ports[`${name}Inspector`])],
      ...['--persist-to', persistTo],
      ...vars.flatMap(([key, value]) => ['--var', `${key}:${value}`]),
    ],
    logFile,
  )
  await waitForUrl(`${localUrl(ports[name])}/robots.txt`, worker).catch((error: unknown) => {
    console.error(readFileSync(logFile, 'utf8'))
    throw error
  })
}

async function checkPorts() {
  for (const [name, port] of Object.entries(ports)) {
    if (name.startsWith('mailpit')) continue
    if (await isPortBusy(port)) {
      throw new Error(`Porta ${port} già occupata (${name}). Porte modificabili: vedi README.md`)
    }
  }
}

/** Con una variabile del progetto mancante ogni endpoint risponderebbe 503: meglio dirlo subito. */
function checkProjectVars() {
  const configs = readWranglerConfigs()
  const problems = instances.flatMap((instance) => {
    const { name, env } = instance
    // Come Wrangler: se c'è il file di un ambiente, vale solo quello
    const file = [`.dev.vars.${env}`, '.dev.vars'].find((path) => existsSync(path))
    const devVars = file ? parseEnv(readFileSync(file, 'utf8')) : {}
    const commandLine = Object.fromEntries(instanceVars(projectSetup, instance, fakeServices))
    const invalid = invalidProjectVars(projectEnv, loadedVars(configs[env]!, devVars, commandLine))
    return invalid.length > 0 ? [`  - Worker "${name}": ${invalid.join(', ')}`] : []
  })
  if (problems.length === 0) return
  throw new Error(
    `Variabili di site/env.ts mancanti o non valide:\n${problems.join('\n')}\n` +
      'Servono un valore in .dev.vars e il nome in wrangler.jsonc, oppure un valore finto in ' +
      'test/e2e/project-setup.ts (docs/SEGRETI.md, "Aggiungere un segreto")',
  )
}

async function main() {
  await checkPorts()
  await runNode('Segreti di sviluppo', ['scripts/setup-dev.ts', '--no-media'])
  checkProjectVars()

  // Si cerca il Worker e non la cartella: `yarn dev` la svuota senza toglierla
  const isBuilt = ['.output', `.output-${VARIANT}`].every((dir) =>
    existsSync(`${dir}/server/index.mjs`),
  )
  if (skipBuild && isBuilt) {
    console.log('\n▶ Build: riuso quello esistente')
  } else {
    await run('Build', 'yarn', ['build'], buildEnv)
    await run('Build della configurazione alternativa', 'yarn', ['build'], {
      ...buildEnv,
      BUILD_VARIANT: VARIANT,
      SITE_DIR: 'test/fixtures/site-variant',
    })
  }

  await run('Test sull’output compilato', 'yarn', ['vitest', 'run', '--project', 'output'])

  rmSync(STATE_DIR, { recursive: true, force: true })
  mkdirSync(STATE_DIR, { recursive: true })
  for (const { name, env } of instances) {
    const persistTo = `${STATE_DIR}/${name}`
    await runNode(`Immagini di prova (${name})`, [
      'scripts/media-sync.ts',
      '--seed',
      ...['--source', 'test/fixtures/media', '--persist-to', persistTo],
    ])
    await projectSetup.prepare?.({ name, env, persistTo })
  }

  console.log('\n▶ Avvio di Mailpit, finti servizi e Worker')
  await startMailpit()
  const services: Server = await startFakeServices(ports.fakeServices, projectSetup.fakeService)
  try {
    await Promise.all(instances.map(startWorker))
    await run('Test nel browser', 'yarn', ['playwright', 'test', ...playwrightArgs])
  } finally {
    services.closeAllConnections()
    services.close()
  }
}

/**
 * Nella copia non si ripete `mobile`: dal tipo di schermo non dipende chi risponde. Senza dipendenze tra
 * i gruppi, che lo richiamerebbero: con un solo processo l'ordine resta quello di playwright.config.ts.
 */
const STATIC_ARGS = [
  ...['api', 'desktop', 'variant', 'logs'].map((project) => `--project=${project}`),
  '--no-deps',
]
let staticSite: string | undefined

async function testStaticSite() {
  // Il percorso vero: su macOS la cartella temporanea è un collegamento, e i build confrontano percorsi
  staticSite = realpathSync(mkdtempSync(join(tmpdir(), 'sito-statico-')))
  createStaticSite(process.cwd(), staticSite)
  try {
    await run(
      'Gli stessi test su un sito tutto statico',
      process.execPath,
      ['scripts/e2e.ts', ...(playwrightArgs.length > 0 ? playwrightArgs : STATIC_ARGS)],
      {},
      staticSite,
    )
  } finally {
    saveStaticLogs(staticSite)
  }
}

/** La copia si cancella: i log restano accanto agli altri, dove li mostra anche la CI. */
function saveStaticLogs(copy: string) {
  const source = `${copy}/${STATE_DIR}`
  if (!existsSync(source)) return
  mkdirSync(STATE_DIR, { recursive: true })
  for (const name of readdirSync(source)) {
    if (name.endsWith('.log')) cpSync(`${source}/${name}`, `${STATE_DIR}/statico-${name}`)
  }
  if (existsSync(`${source}/results`)) {
    cpSync(`${source}/results`, `${STATE_DIR}/results-statico`, { recursive: true })
  }
}

const removeStaticSite = () => {
  if (staticSite) rmSync(staticSite, { recursive: true, force: true })
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(
    signal,
    () =>
      void stopProcesses().then(() => {
        removeStaticSite()
        process.exit(130)
      }),
  )
}

try {
  // In una derivata, e nella copia stessa, i test girano già sulla configurazione vera del progetto
  const isBase = site.workerName === BASE_WORKER_NAME
  if (onlyStatic && !isBase) throw new Error('--static serve solo alla base')
  if (!onlyStatic) {
    await main()
    // La copia usa le stesse porte
    await stopProcesses()
  }
  if (isBase && (onlyStatic || args.length === 0)) await testStaticSite()
} catch (error) {
  console.error(`\n✖ ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  await stopProcesses()
  removeStaticSite()
}
