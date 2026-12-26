import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  collectVariables,
  failureMessage,
  planDeploy,
  readDotenv,
  runDeploy,
  type Step,
} from '../../../scripts/lib/deploy.ts'
import { findTreeRefusal, nuxtrcSettings, readTreeState } from '../../../scripts/lib/deploy-tree.ts'
import {
  listEnvironments,
  readPublishedPaths,
  readWranglerConfigs,
} from '../../../scripts/lib/read-wrangler.ts'
import { findSiteDeploys } from '../../helpers/site-deploys.ts'

const environments = ['production', 'preview']
const plan = (args: string[] = [], env: Record<string, string | undefined> = {}) =>
  planDeploy(args, env, environments)

/**
 * Il lettore vero di .env, preso dove lo prende Nuxt: nuxt → @nuxt/kit → c12 (che usa dotenv). Se questa
 * catena cambia, prima di toccare i test va riverificato come `nuxt build` legge .env
 */
function resolveC12(): string {
  const fromNuxt = createRequire(resolve('node_modules/nuxt/package.json'))
  return createRequire(fromNuxt.resolve('@nuxt/kit')).resolve('c12')
}

describe('yarn deploy', () => {
  it.each(['true', '1', 'false'])(
    'con ALLOW_EXAMPLE_DATA=%s si rifiuta, in ogni ambiente, e dice come rimediare',
    (value) => {
      for (const args of [[], ['--env', 'preview']]) {
        const result = plan(args, { ALLOW_EXAMPLE_DATA: value })
        expect(result).toMatchObject({ ok: false })
        expect(result).not.toHaveProperty('steps')
        expect(JSON.stringify(result)).toContain('unset ALLOW_EXAMPLE_DATA')
      }
    },
  )

  it.each([
    ...['BUILD_VARIANT', 'SITE_DIR', 'MEDIA_LOCAL', 'TEST', 'VITEST', 'DEBUG', 'SERVER_PRESET'],
    ...['NITRO_PRESET', 'NUXT_SITE_URL', 'NUXT_PUBLIC_SITE_URL', 'NUXT_APP_BASE_URL'],
    ...['NUXT_APP_CDN_URL', 'NUXT_SITE_ENV', 'WRANGLER_BUILD_CONDITIONS'],
  ])('si rifiuta anche con %s, che cambia il build', (name) => {
    const result = plan([], { [name]: 'variant' })
    expect(result).toMatchObject({ ok: false })
    expect(JSON.stringify(result)).toContain(`unset ${name}`)
  })

  it.each([
    ['VERCEL_ENV', { VERCEL_ENV: 'preview' }],
    ['CONTEXT', { NETLIFY: 'true', CONTEXT: 'deploy-preview' }],
    ['CONTEXT', { NETLIFY: 'true', CONTEXT: 'branch-deploy' }],
  ])('si rifiuta con %s di un’anteprima: il sito vieterebbe i motori di ricerca', (name, env) => {
    const result = plan([], env)
    expect(result).toMatchObject({ ok: false })
    expect(JSON.stringify(result)).toContain(`unset ${name}`)
  })

  it.each([
    ...['WRANGLER_CI_OVERRIDE_NAME', 'CLOUDFLARE_API_BASE_URL', 'CF_API_BASE_URL'],
    ...['WRANGLER_API_ENVIRONMENT', 'CLOUDFLARE_COMPLIANCE_REGION', 'CLOUDFLARE_API_HEADERS'],
    ...['WRANGLER_AUTH_DOMAIN', 'WRANGLER_AUTH_URL', 'WRANGLER_TOKEN_URL'],
  ])('si rifiuta con %s, che cambia dove si pubblica, anche se vuota', (name) => {
    for (const value of ['altrove', '']) {
      for (const args of [[], ['--env', 'preview']]) {
        const result = plan(args, { [name]: value })
        expect(result).toMatchObject({ ok: false })
        expect(JSON.stringify(result)).toContain(`unset ${name}`)
      }
    }
  })

  it('elenca insieme tutte le variabili da togliere', () => {
    const result = plan([], { BUILD_VARIANT: 'variant', NODE_ENV: 'test', SITE_DIR: 'x', CI: '1' })
    const names = [...JSON.stringify(result).matchAll(/unset (\w+)/g)].map(([, name]) => name)
    expect(names).toEqual(['BUILD_VARIANT', 'NODE_ENV', 'SITE_DIR'])
  })

  it('non si rifiuta per le variabili che non cambiano il build', () => {
    // Confrontato l'output di ogni build con quello senza variabili: è uguale
    const harmless = {
      ...{ CI: '1', NODE_ENV: 'development', NUXT_TELEMETRY_DISABLED: '1', NODE_OPTIONS: '-r x' },
      ...{ TEST_HOOKS: 'true', TEST_DOH_URL: 'http://x', TEST_BREVO_URL: 'http://x' },
      ...{ WRANGLER_PORT: '8787', DEV_PORT: '3000', MAILPIT_HTTP_PORT: '8025', PORT: '1' },
      ...{ CLOUDFLARE_ACCOUNT_ID: 'x', CLOUDFLARE_API_TOKEN: 'x', R2_ACCOUNT_ID: 'x' },
      // Di altri servizi: cambiano il build solo con i valori di un'anteprima
      ...{ VERCEL_ENV: 'production', CONTEXT: 'deploy-preview', URL: 'https://x', SITE_NAME: 'x' },
      // Letti da Wrangler, ma non spostano il sito: vedi DESTINATION_VARIABLES
      ...{ CLOUDFLARE_ENV: 'preview', CLOUDFLARE_AUTH_PROFILE: 'x', WRANGLER_CI_MATCH_TAG: 'x' },
      ...{ HTTPS_PROXY: 'http://x', COMPATIBILITY_DATE: '2024-01-01', CF_PAGES: '1', VERCEL: '1' },
    }
    expect(plan([], harmless)).toMatchObject({ ok: true })
    expect(plan([], { NETLIFY: 'true', CONTEXT: 'production' })).toMatchObject({ ok: true })
  })

  it('conosce ogni variabile che la base legge durante il build', () => {
    // Il resto di nuxt.config.ts è del progetto
    const [baseConfig] = readFileSync('nuxt.config.ts', 'utf8').split('--- Aggiunte del progetto')
    // Solo i moduli della base: un progetto può averne di propri
    const modules = ['modules/site', 'modules/worker'].flatMap((dir) =>
      readdirSync(dir)
        .filter((file) => file.endsWith('.ts'))
        .map((file) => readFileSync(join(dir, file), 'utf8')),
    )
    const names = [baseConfig!, ...modules].flatMap((source) =>
      [...source.matchAll(/\benv\.([A-Z][A-Z_]+)/g)].map(([, name]) => name!),
    )
    expect(names).toEqual(expect.arrayContaining(['BUILD_VARIANT', 'SITE_DIR', 'VITEST']))
    for (const name of new Set(names)) {
      // Di NODE_ENV conta un solo valore: `nuxt build` sostituisce gli altri con production
      const value = name === 'NODE_ENV' ? 'test' : 'true'
      expect(plan([], { [name]: value }), name).toMatchObject({ ok: false })
    }
  })

  it('senza la variabile, o con la variabile vuota, costruisce e poi pubblica in produzione', () => {
    for (const env of [{}, { ALLOW_EXAMPLE_DATA: '' }, { ALLOW_EXAMPLE_DATA: undefined }]) {
      expect(plan([], env)).toEqual({
        ok: true,
        target: 'production',
        steps: [
          ['yarn', 'build'],
          ['wrangler', 'deploy', '--env', 'production', '--config', 'wrangler.jsonc'],
        ],
      })
    }
  })

  it.each([[['--env', 'preview']], [['--env=preview']]])(
    'con %j pubblica l’anteprima, con gli stessi controlli',
    (args) => {
      expect(plan(args)).toMatchObject({
        target: 'preview',
        steps: [
          ['yarn', 'build'],
          ['wrangler', 'deploy', '--env', 'preview', '--config', 'wrangler.jsonc'],
        ],
      })
    },
  )

  it.each([
    [['--env', 'staging'], 'production, preview'],
    [['--env'], '--env'],
    [['--env='], 'production, preview'],
    [['--dry-run'], '--dry-run'],
    [['preview'], 'preview'],
    [['--env', 'preview', '--env', 'production'], '--env'],
  ])('con argomenti che non conosce (%j) non pubblica nulla', (args, hint) => {
    const result = plan(args)
    expect(result).toMatchObject({ ok: false })
    expect(JSON.stringify(result)).toContain(hint)
  })

  it('se un passo fallisce dice che nulla è online solo quando è vero', () => {
    const result = plan()
    if (!result.ok) throw new Error(result.message)
    const [build, publish] = result.steps.map(failureMessage)
    expect(build).toContain('yarn build')
    expect(build).toContain('nulla è stato pubblicato')
    // Wrangler può fermarsi a metà, per esempio dopo aver caricato il Worker
    expect(publish).toContain('wrangler deploy --env production')
    expect(publish).not.toContain('nulla è stato pubblicato')
    expect(publish).toContain('Cloudflare')
  })

  it('pubblica solo negli ambienti di wrangler.jsonc, e production c’è', () => {
    expect(listEnvironments()).toContain('production')
    expect(planDeploy([], {}, ['preview'])).toMatchObject({ ok: false })
  })

  it('è il comando di package.json, e nessuno script chiama Wrangler per pubblicare senza di lui', () => {
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as {
      scripts: Record<string, string>
    }
    // Un progetto può aggiungere passi propri (es. le migrazioni) prima o dopo, ma passa di qui
    expect(scripts.deploy).toMatch(/(?:^|&& )node scripts\/deploy\.ts(?: |$)/)
    const direct = Object.entries(scripts).filter(
      ([, command]) => findSiteDeploys(command).length > 0,
    )
    expect(direct).toEqual([])
  })

  it('un progetto può pubblicare un altro Worker con Wrangler, il sito mai', () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'deploy-'))
    const [siteName] = Object.values(readWranglerConfigs()).map(({ name }) => name)
    const config = (file: string, content: object) => {
      mkdirSync(join(rootDir, file, '..'), { recursive: true })
      writeFileSync(join(rootDir, file), JSON.stringify(content))
    }
    const tool = { name: 'prova-strumento', main: 'index.ts' }
    config('wrangler.jsonc', tool)
    config('scripts/strumento/wrangler.jsonc', { ...tool, env: { production: {} } })
    config('scripts/omonimo.jsonc', { ...tool, name: siteName })
    config('scripts/ambiente.jsonc', { ...tool, env: { production: { name: siteName } } })
    config('scripts/copia.jsonc', { ...tool, main: '../.output/server/index.mjs' })
    config('scripts/file.jsonc', { ...tool, assets: { directory: '../.output/public' } })
    config('scripts/senza-nome.jsonc', { main: 'index.ts' })
    const other = 'scripts/strumento/wrangler.jsonc'
    try {
      for (const command of [
        `wrangler deploy --config ${other}`,
        `npx wrangler deploy -c "./${other}" --env production`,
        `yarn lint && yarn wrangler --config=${other} deploy`,
        `node node_modules/wrangler/bin/wrangler.js deploy --config ${other}`,
        `wrangler versions upload --config ${other} --tag v1 --message prova`,
        `wrangler deploy --config ${other} --var NOME:valore --minify --keep-vars`,
        'wrangler deploy --env production --dry-run',
        'wrangler deploy --env production --dry-run true',
        'wrangler dev --env= --port 8787',
        'node scripts/deploy.ts --env preview',
        'wrangler tail --env production',
      ]) {
        expect(findSiteDeploys(command, rootDir), command).toEqual([])
      }
      for (const command of [
        'wrangler deploy',
        'npx  wrangler   deploy --env production',
        'npx wrangler@4 deploy --env production',
        'npx wrangler@latest versions deploy --env production',
        'yarn wrangler --env production deploy',
        'node node_modules/wrangler/bin/wrangler.js deploy',
        'wrangler versions upload --env production',
        'wrangler versions deploy --env production',
        // La configurazione del sito, scritta in altri modi
        'wrangler deploy --config wrangler.jsonc',
        'wrangler deploy --config=./scripts/../wrangler.jsonc',
        // Un'altra configurazione che pubblica il sito, o che non si sa cosa pubblica
        ...['omonimo', 'ambiente', 'copia', 'file', 'senza-nome', 'inesistente'].map(
          (name) => `wrangler deploy --config scripts/${name}.jsonc`,
        ),
        'wrangler deploy --config $CONFIG',
        'wrangler deploy --config',
        `wrangler deploy --config ${other} --name ${siteName}`,
        // Il nome si cambia anche con la variabile che `yarn deploy` rifiuta
        `WRANGLER_CI_OVERRIDE_NAME=${siteName} wrangler deploy --config ${other}`,
        `env WRANGLER_CI_OVERRIDE_NAME=${siteName} npx wrangler deploy -c ${other}`,
        `export WRANGLER_CI_OVERRIDE_NAME=${siteName} && wrangler deploy --config ${other}`,
        `wrangler deploy --config ${other} --cwd ..`,
        `wrangler deploy --config ${other} --config wrangler.jsonc`,
        `cd scripts/strumento && wrangler deploy`,
        // Il permesso vale per un comando, non per quelli accanto
        `wrangler deploy --config ${other} && wrangler deploy`,
        'wrangler deploy --env production; wrangler deploy --dry-run',
        // Sulla riga di comando un file o una cartella sostituiscono `main` e `assets` della
        // configurazione: con quella di un altro Worker andrebbe online il build del sito
        `wrangler deploy .output/server/index.mjs --config ${other}`,
        `wrangler deploy --config ${other} .output/server/index.mjs --assets .output/public`,
        `wrangler deploy --config ${other} --assets=.output/public`,
        `wrangler deploy --config ${other} --minify $SCRIPT`,
        `wrangler --config ${other} versions upload .output/server/index.mjs`,
        // Per Wrangler `--dry-run false` non è una prova: pubblica davvero
        'wrangler deploy --env production --dry-run false',
        'wrangler deploy --env production --dry-run=false',
        'wrangler deploy --env production --dry-run --no-dry-run',
      ]) {
        expect(findSiteDeploys(command, rootDir), command).toHaveLength(1)
      }
    } finally {
      rmSync(rootDir, { recursive: true, force: true })
    }
  })

  it('pubblica solo ciò che ha appena costruito, mai un output precedente', () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'deploy-'))
    const published = ['.output/server/index.mjs', '.output/public']
    const write = (output: string) => {
      mkdirSync(join(rootDir, output, 'server'), { recursive: true })
      mkdirSync(join(rootDir, output, 'public'), { recursive: true })
      writeFileSync(join(rootDir, output, 'server/index.mjs'), '')
    }
    const deploy = (build: () => boolean, paths = published) => {
      write('.output')
      const result = plan()
      if (!result.ok) throw new Error(result.message)
      const commands: string[] = []
      const run = ([command]: Step) => {
        commands.push(command)
        return command === 'wrangler' || build()
      }
      return { failure: runDeploy(result.steps, { rootDir, published: paths, run }), commands }
    }
    const buildIn = (output: string) => () => (write(output), true)
    try {
      expect(deploy(buildIn('.output'))).toEqual({ failure: null, commands: ['yarn', 'wrangler'] })
      // Il build scrive altrove, non scrive nulla o fallisce: Wrangler non parte mai
      for (const build of [buildIn('.output-variant'), () => true, () => false]) {
        const { failure, commands } = deploy(build)
        expect(commands).toEqual(['yarn'])
        expect(failure).toContain('nulla è stato pubblicato')
      }
      // wrangler.jsonc indica una cartella diversa da quella del build
      const other = deploy(buildIn('.output'), [
        '.output/server/index.mjs',
        '.output-variant/public',
      ])
      expect(other.commands).toEqual(['yarn'])
      expect(other.failure).toContain('.output-variant/public')
      expect(deploy(buildIn('.output'), []).commands).toEqual(['yarn'])
    } finally {
      rmSync(rootDir, { recursive: true, force: true })
    }
  })

  it('pubblica i percorsi di wrangler.jsonc', () => {
    expect(readPublishedPaths('production')).toEqual(['.output/server/index.mjs', '.output/public'])
  })

  it('trova le variabili anche in .env, che `nuxt build` legge, senza mostrarne i valori', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'deploy-'))
    try {
      writeFileSync(join(cwd, '.env'), 'R2_SECRET_ACCESS_KEY=riservato\nBUILD_VARIANT=nascosto\n')
      const result = spawnSync(process.execPath, [resolve('scripts/deploy.ts')], {
        cwd,
        env: { PATH: process.env.PATH },
        encoding: 'utf8',
      })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('unset BUILD_VARIANT')
      expect(result.stderr).not.toMatch(/riservato|nascosto|R2_/)
      expect(readdirSync(cwd)).toEqual(['.env'])
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  // Wrangler li legge tutti, uno sopra l'altro: provato con `wrangler deploy --dry-run`. Il primo lo
  // legge Yarn, e lo passa a `yarn build`: provato con `yarn node -p process.env.NOME`
  it.each([
    ['.env.yarn', []],
    ['.env', []],
    ['.env.local', []],
    ['.env.production', []],
    ['.env.production.local', []],
    ['.env.preview', ['--env', 'preview']],
    ['.env.preview.local', ['--env=preview']],
  ])('trova le variabili anche in %s, senza mostrarne i valori', (file, args) => {
    const cwd = mkdtempSync(join(tmpdir(), 'deploy-'))
    try {
      writeFileSync(join(cwd, file), 'ALTRA=riservato\nWRANGLER_CI_OVERRIDE_NAME=nascosto\n')
      const result = spawnSync(process.execPath, [resolve('scripts/deploy.ts'), ...args], {
        cwd,
        // Vuota nella shell non basta a coprirla: Wrangler usa comunque quella del file
        env: { PATH: process.env.PATH, WRANGLER_CI_OVERRIDE_NAME: '' },
        encoding: 'utf8',
      })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('unset WRANGLER_CI_OVERRIDE_NAME')
      expect(result.stderr).toContain(file)
      expect(result.stderr).not.toMatch(/riservato|nascosto|ALTRA/)
      expect(readdirSync(cwd)).toEqual([file])
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('legge i file dell’ambiente su cui pubblica, e la shell vince se non è vuota', () => {
    const files: Record<string, string> = {
      '.env': 'A=env\nB=env\nC=env\n',
      '.env.preview': 'SOLO_ANTEPRIMA=x\n',
      '.env.production': 'SOLO_PRODUZIONE=x\n',
    }
    const collect = (args: string[]) =>
      collectVariables(args, { A: 'shell', B: '', C: undefined, D: '' }, (name) => files[name])
    expect(collect([])).toEqual({ A: 'shell', B: 'env', C: 'env', D: '', SOLO_PRODUZIONE: 'x' })
    expect(collect(['--env', 'preview'])).toMatchObject({ SOLO_ANTEPRIMA: 'x' })
    expect(collect(['--env', 'preview'])).not.toHaveProperty('SOLO_PRODUZIONE')
  })

  it('una variabile di .env.yarn vince anche sulla shell, come nei comandi avviati da Yarn', () => {
    const files: Record<string, string> = {
      '.env.yarn': 'NODE_ENV=test\nSOLO_YARN=x\n',
      '.env': 'NODE_ENV=production\n',
    }
    const collect = (shell: Record<string, string>) =>
      collectVariables([], shell, (name) => files[name])
    expect(collect({ NODE_ENV: 'production' })).toEqual({ NODE_ENV: 'test', SOLO_YARN: 'x' })
    expect(plan([], collect({ NODE_ENV: 'production' })).ok).toBe(false)
    // Senza quel file resta la regola di prima
    files['.env.yarn'] = ''
    expect(plan([], collect({ NODE_ENV: 'production' })).ok).toBe(true)
  })

  // Forme che `nuxt build` legge, perché usa dotenv, e che `parseEnv` di Node salta o legge vuote
  const DOTENV_ONLY: [form: string, text: string][] = [
    ['dopo il BOM che alcuni editor di Windows mettono a inizio file', '﻿NAME=true\n'],
    ['con gli a capo di solo \\r', 'R2_ACCOUNT_ID=x\rNAME=true\r'],
    ['come `NOME: valore`', 'NAME: true\n'],
    ['dopo `export` e una tabulazione', 'export\tNAME=true\n'],
    ['con il valore tra virgolette sulla riga dopo', 'NAME=\n"true"\n'],
    ['con l’uguale sulla riga dopo', 'NAME\n= true\n'],
  ]
  const ORDINARY = [
    'NAME=true\n',
    '  export NAME = "true" # commento\r\n',
    "R2_ACCOUNT_ID='x'\n\nNAME=`true`\n",
  ]
  // Qui NAME è una riga di un valore su più righe: `nuxt build` non la legge, il controllo sì
  const INSIDE_A_VALUE = 'R2_SECRET_ACCESS_KEY="-----BEGIN\nNAME=true\n-----END"\n'

  it.each(DOTENV_ONLY)('in .env trova una variabile scritta %s', (_form, text) => {
    for (const name of ['ALLOW_EXAMPLE_DATA', 'NUXT_SITE_URL']) {
      const result = plan([], readDotenv(text.replace('NAME', name)))
      expect(result.ok).toBe(false)
      expect(JSON.stringify(result)).toContain(`unset ${name}`)
    }
  })

  it('in .env legge ogni nome che legge `nuxt build`', async () => {
    const { loadDotenv } = (await import(pathToFileURL(resolveC12()).href)) as {
      loadDotenv: (options: object) => Promise<Record<string, string>>
    }
    const cwd = mkdtempSync(join(tmpdir(), 'deploy-'))
    try {
      for (const text of [...DOTENV_ONLY.map(([, text]) => text), ...ORDINARY, INSIDE_A_VALUE]) {
        writeFileSync(join(cwd, '.env'), text)
        const build = await loadDotenv({ cwd, fileName: '.env', env: {} })
        expect(Boolean(build.NAME), JSON.stringify(text)).toBe(text !== INSIDE_A_VALUE)
        expect(Object.keys(readDotenv(text)), JSON.stringify(text)).toEqual(
          expect.arrayContaining(Object.keys(build)),
        )
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('in .env non scambia per variabili i commenti, i valori e le voci di .env.example', () => {
    expect(plan([], readDotenv(readFileSync('.env.example', 'utf8'))).ok).toBe(true)
    const text = '# ALLOW_EXAMPLE_DATA=true\nR2_ACCOUNT_ID=x # NUXT_SITE_URL=y\nNOTE="SITE_DIR=z"\n'
    expect(plan([], readDotenv(text)).ok).toBe(true)
  })

  it('lo script trova in .env anche una variabile che solo `nuxt build` sa leggere', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'deploy-'))
    try {
      writeFileSync(join(cwd, '.env'), '﻿BUILD_VARIANT=nascosto\nR2_SECRET_ACCESS_KEY=riservato\n')
      const result = spawnSync(process.execPath, [resolve('scripts/deploy.ts')], {
        cwd,
        env: { PATH: process.env.PATH },
        encoding: 'utf8',
      })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('unset BUILD_VARIANT')
      expect(result.stderr).not.toMatch(/riservato|nascosto|R2_/)
      expect(readdirSync(cwd)).toEqual(['.env'])
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('lo script si ferma prima di costruire: nessun file creato, nessun comando lanciato', () => {
    // In una cartella vuota: se il controllo saltasse, build e Wrangler non potrebbero partire
    const cwd = mkdtempSync(join(tmpdir(), 'deploy-'))
    try {
      const result = spawnSync(process.execPath, [resolve('scripts/deploy.ts')], {
        cwd,
        env: { ...process.env, ALLOW_EXAMPLE_DATA: 'true' },
        encoding: 'utf8',
      })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('ALLOW_EXAMPLE_DATA')
      expect(result.stderr).toContain('unset ALLOW_EXAMPLE_DATA')
      expect(result.stdout).toBe('')
      expect(readdirSync(cwd)).toEqual([])
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })
})

/** Senza le variabili di un hook in corso (`GIT_DIR`…) né la configurazione di chi esegue i test */
const git = (cwd: string, ...args: string[]) => {
  const identity = ['-c', 'user.name=Prova', '-c', 'user.email=prova@example.com']
  const { status, stderr } = spawnSync('git', [...identity, ...args], {
    cwd,
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    encoding: 'utf8',
  })
  if (status !== 0) throw new Error(stderr)
}
const commitAll = (cwd: string) => {
  git(cwd, 'add', '--all')
  git(cwd, 'commit', '--quiet', '--message', 'prova')
}

/** Come il .gitignore della base, per ciò che serve qui */
const IGNORED = 'node_modules\n.nuxt*\n.output*\n.env*\n.cache\n*.log\n.DS_Store\n'

/** Registra le variabili ricevute, senza eseguire nulla del comando che sostituisce */
const recorder = (file: string, extra = '') =>
  `require('node:fs').writeFileSync(${JSON.stringify(file)}, JSON.stringify(process.env));${extra}`

/**
 * Una cartella da cui `scripts/deploy.ts` può arrivare in fondo senza pubblicare: `yarn` e Wrangler sono
 * finti e annotano solo con quale ambiente sono partiti.
 */
function withFakeProject(
  files: Record<string, string>,
  check: (deploy: (shell?: Record<string, string>) => FakeDeploy, cwd: string) => void,
) {
  const parent = mkdtempSync(join(tmpdir(), 'deploy-'))
  const cwd = join(parent, 'progetto')
  const write = (path: string, content: string, mode?: number) => {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, content, { mode })
  }
  const logs = { yarn: join(parent, 'yarn.json'), wrangler: join(parent, 'wrangler.json') }
  // Ciò che il build vero scriverebbe: senza, Wrangler non partirebbe
  const build = `const fs = require('node:fs');
    fs.mkdirSync('.output/server', { recursive: true });
    fs.mkdirSync('.output/public', { recursive: true });
    fs.writeFileSync('.output/server/index.mjs', '')`
  write(
    join(parent, 'bin/yarn'),
    `#!${process.execPath}\n${recorder(logs.yarn, `(() => {${build}})()`)}`,
    0o755,
  )
  write(join(cwd, 'node_modules/wrangler/bin/wrangler.js'), recorder(logs.wrangler))
  const config = {
    name: 'prova-deploy',
    compatibility_date: '2026-01-01',
    main: '.output/server/index.mjs',
    assets: { directory: '.output/public' },
    env: { production: { name: 'prova-deploy' } },
  }
  write(join(cwd, 'wrangler.jsonc'), JSON.stringify(config))
  for (const [file, content] of Object.entries(files)) write(join(cwd, file), content)
  write(
    join(cwd, '.gitignore'),
    'node_modules\n.nuxt*\n.output*\n.env*\n.cache\n*.log\n.DS_Store\n',
  )
  git(cwd, 'init', '--quiet')
  commitAll(cwd)
  const readLog = (file: string) =>
    existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>) : null
  try {
    check((shell = {}) => {
      for (const file of Object.values(logs)) rmSync(file, { force: true })
      const { status, stderr } = spawnSync(process.execPath, [resolve('scripts/deploy.ts')], {
        cwd,
        env: { PATH: `${join(parent, 'bin')}:${process.env.PATH}`, HOME: parent, ...shell },
        encoding: 'utf8',
      })
      return { status, stderr, yarn: readLog(logs.yarn), wrangler: readLog(logs.wrangler) }
    }, cwd)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
}

interface FakeDeploy {
  status: number | null
  stderr: string
  /** Variabili ricevute dal comando, `null` se non è mai partito */
  yarn: Record<string, string> | null
  wrangler: Record<string, string> | null
}

describe('le credenziali per pubblicare', () => {
  const CREDENTIALS = {
    ...{ CLOUDFLARE_API_TOKEN: 'riservato', CLOUDFLARE_ACCOUNT_ID: 'riservato' },
    ...{ CF_API_TOKEN: 'riservato', WRANGLER_R2_SQL_AUTH_TOKEN: 'riservato' },
    ...{ R2_SECRET_ACCESS_KEY: 'riservato' },
  }

  it('dalla shell arrivano a Wrangler e non a `yarn build`, che riceve tutto il resto', () => {
    withFakeProject({}, (deploy) => {
      const { status, stderr, yarn, wrangler } = deploy({ ...CREDENTIALS, ALTRA: 'x' })
      expect(status, stderr).toBe(0)
      expect(wrangler).toMatchObject({ ...CREDENTIALS, ALTRA: 'x' })
      expect(yarn).toMatchObject({ ALTRA: 'x' })
      expect(JSON.stringify(yarn)).not.toContain('riservato')
      for (const name of Object.keys(CREDENTIALS)) expect(yarn).not.toHaveProperty(name)
    })
  })

  it('scritte in .env, `nuxt build` le trova già presenti ma vuote, e quindi non le legge', async () => {
    const text = 'CLOUDFLARE_API_TOKEN=riservato\nR2_SECRET_ACCESS_KEY=riservato\nALTRA=x\n'
    let received: Record<string, string> | null = null
    withFakeProject({ '.env': text }, (deploy) => {
      received = deploy({ CLOUDFLARE_API_TOKEN: 'riservato' }).yarn
    })
    expect(received).toMatchObject({ CLOUDFLARE_API_TOKEN: '', R2_SECRET_ACCESS_KEY: '' })
    expect(received).not.toHaveProperty('ALTRA')

    // Lo stesso lettore di `nuxt build`, sullo stesso file
    const { setupDotenv } = (await import(pathToFileURL(resolveC12()).href)) as {
      setupDotenv: (options: object) => Promise<unknown>
    }
    const cwd = mkdtempSync(join(tmpdir(), 'deploy-'))
    try {
      writeFileSync(join(cwd, '.env'), text)
      const env: Record<string, string> = { ...received! }
      await setupDotenv({ cwd, fileName: '.env', env })
      expect(env).toMatchObject({ CLOUDFLARE_API_TOKEN: '', R2_SECRET_ACCESS_KEY: '', ALTRA: 'x' })
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('in .env.yarn fermano tutto, perché Yarn le darebbe comunque al build', () => {
    withFakeProject({ '.env.yarn': 'ALTRA=x\nCLOUDFLARE_API_TOKEN=riservato\n' }, (deploy, cwd) => {
      const refused = deploy()
      expect(refused).toMatchObject({ status: 1, yarn: null, wrangler: null })
      expect(refused.stderr).toContain('- CLOUDFLARE_API_TOKEN')
      expect(refused.stderr).toContain('.env.local')
      expect(refused.stderr).not.toMatch(/riservato|ALTRA/)
      writeFileSync(join(cwd, '.env.yarn'), 'ALTRA=x\n')
      expect(deploy().status).toBe(0)
    })
  })

  it('al build dice a Yarn di leggere solo .env.yarn, qualunque altro file gli sia stato indicato', () => {
    withFakeProject({}, (deploy) => {
      const shell = { ...CREDENTIALS, YARN_INJECT_ENVIRONMENT_FILES: '.env.local' }
      const { status, stderr, yarn, wrangler } = deploy(shell)
      expect(status, stderr).toBe(0)
      expect(yarn).toMatchObject({ YARN_INJECT_ENVIRONMENT_FILES: '.env.yarn?' })
      expect(wrangler).toMatchObject(shell)
    })
  })

  /**
   * Con lo Yarn vero, perché qui conta cosa fa lui: con `injectEnvironmentFiles` legge altri file, e ne
   * passa le variabili a ogni comando al posto di quelle ricevute. Un token in `.env.local`, dove la
   * guida dice di tenerlo, tornerebbe così nel build dopo che lo script l'ha tolto.
   */
  it('lo Yarn vero non rimette nel build le credenziali di un file che gli è stato detto di leggere', () => {
    const parent = mkdtempSync(join(tmpdir(), 'deploy-'))
    const cwd = join(parent, 'progetto')
    const logs = { build: join(parent, 'build.json'), wrangler: join(parent, 'wrangler.json') }
    const write = (path: string, content: string) => {
      mkdirSync(join(cwd, path, '..'), { recursive: true })
      writeFileSync(join(cwd, path), content)
    }
    const { packageManager } = JSON.parse(readFileSync('package.json', 'utf8')) as {
      packageManager: string
    }
    // Solo ciò che serve a trovare Yarn: non le variabili dei test, che fermerebbero la pubblicazione
    const shell = Object.fromEntries(
      Object.entries(process.env).filter(([name]) =>
        /^(?:PATH|HOME|COREPACK_\w+|XDG_\w+)$/.test(name),
      ),
    )
    const yarn = (...args: string[]) =>
      spawnSync('yarn', args, { cwd, env: shell, encoding: 'utf8' })
    const readLog = (file: string) =>
      JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    try {
      write(
        'package.json',
        JSON.stringify({
          name: 'prova-deploy',
          packageManager,
          scripts: { build: 'node build.cjs' },
        }),
      )
      write(
        '.yarnrc.yml',
        'nodeLinker: node-modules\nenableTelemetry: false\nenableImmutableInstalls: false\n' +
          'injectEnvironmentFiles:\n  - .env.local\n',
      )
      write('yarn.lock', '')
      write('.env.local', 'CLOUDFLARE_API_TOKEN=riservato\nR2_SECRET_ACCESS_KEY=riservato\n')
      write(
        'build.cjs',
        recorder(
          logs.build,
          `require('node:fs').mkdirSync('.output/server', { recursive: true });
          require('node:fs').mkdirSync('.output/public', { recursive: true });
          require('node:fs').writeFileSync('.output/server/index.mjs', '')`,
        ),
      )
      const config = {
        name: 'prova-deploy',
        compatibility_date: '2026-01-01',
        main: '.output/server/index.mjs',
        assets: { directory: '.output/public' },
        env: { production: { name: 'prova-deploy' } },
      }
      write('wrangler.jsonc', JSON.stringify(config))
      write('.gitignore', `${IGNORED}.yarn\n`)
      const installed = yarn('install')
      expect(installed.status, installed.stdout + installed.stderr).toBe(0)
      // Dopo l'installazione, che altrimenti lo toglierebbe da node_modules
      write('node_modules/wrangler/bin/wrangler.js', recorder(logs.wrangler))
      git(cwd, 'init', '--quiet')
      commitAll(cwd)

      // La premessa: di suo Yarn dà quel file a ogni comando, anche a chi non ha nulla nella shell
      expect(yarn('build').status).toBe(0)
      expect(readLog(logs.build)).toMatchObject({ CLOUDFLARE_API_TOKEN: 'riservato' })
      rmSync(logs.build)

      const { status, stderr } = spawnSync(process.execPath, [resolve('scripts/deploy.ts')], {
        cwd,
        env: { ...shell, CLOUDFLARE_API_TOKEN: 'riservato' },
        encoding: 'utf8',
      })
      expect(status, stderr).toBe(0)
      const build = readLog(logs.build)
      expect(JSON.stringify(build)).not.toContain('riservato')
      expect(build).not.toHaveProperty('CLOUDFLARE_API_TOKEN')
      expect(build).not.toHaveProperty('R2_SECRET_ACCESS_KEY')
      expect(readLog(logs.wrangler)).toMatchObject({ CLOUDFLARE_API_TOKEN: 'riservato' })
    } finally {
      rmSync(parent, { recursive: true, force: true })
    }
  })
})

describe('yarn deploy pubblica solo ciò che è in un commit', () => {
  /**
   * Ogni caso parte da una cartella pulita. Qui si chiama la funzione che usa lo script e non lo script,
   * che carica Wrangler e per tanti casi sarebbe lento: che la usi lo dicono i due test in fondo
   */
  function expectRefusals(cases: [change: (cwd: string) => void, ...hints: (string | RegExp)[]][]) {
    for (const [change, ...hints] of cases) {
      const home = mkdtempSync(join(tmpdir(), 'deploy-'))
      const cwd = join(home, 'progetto')
      try {
        put('app/app.vue', 'uno')(cwd)
        writeFileSync(join(cwd, '.gitignore'), IGNORED)
        git(cwd, 'init', '--quiet')
        commitAll(cwd)
        expect(findTreeRefusal(readTreeState(cwd, { HOME: home }))).toBeNull()
        change(cwd)
        const message = findTreeRefusal(readTreeState(cwd, { HOME: home }))
        expect(message).toContain('Non pubblico nulla')
        for (const hint of hints) {
          if (typeof hint === 'string') expect(message).toContain(hint)
          else expect(message).toMatch(hint)
        }
      } finally {
        rmSync(home, { recursive: true, force: true })
      }
    }
  }
  const put =
    (file: string, content = 'x') =>
    (cwd: string) => {
      mkdirSync(join(cwd, file, '..'), { recursive: true })
      writeFileSync(join(cwd, file), content)
    }
  /** La cartella che contiene il progetto di prova, dove sta ciò che è fuori dal repository */
  const home = (cwd: string) => join(cwd, '..')

  it('si rifiuta con modifiche a file tracciati, o con file che git non conosce', () => {
    expectRefusals([
      [
        put('app/app.vue', 'due'),
        /Modifiche non ancora in un commit:\n- app\/app\.vue\n/,
        'git stash',
      ],
      [(cwd) => rmSync(join(cwd, 'app/app.vue')), '- app/app.vue'],
      // Pronta per il commit, ma non ancora in un commit
      [(cwd) => (put('app/app.vue', 'due')(cwd), git(cwd, 'add', '--all')), '- app/app.vue'],
      // Un file rinominato: il nome nuovo e quello vecchio, tutti e due per intero
      [
        (cwd) => git(cwd, 'mv', 'app/app.vue', 'app/altro.vue'),
        '- app/altro.vue\n',
        '- app/app.vue\n',
      ],
      [
        put('app/pages/pagina con spazi è.vue'),
        'File che git non conosce:\n- app/pages/pagina con spazi è.vue',
      ],
      // Anche fuori dal codice, e anche se chi usa il computer li nasconde da `git status`
      [
        (cwd) => (git(cwd, 'config', 'status.showUntrackedFiles', 'no'), put('appunti.txt')(cwd)),
        '- appunti.txt',
      ],
      // Con questi, git non mostrerebbe più la modifica
      ...['--assume-unchanged', '--skip-worktree'].map((flag): [(cwd: string) => void, string] => [
        (cwd) => (git(cwd, 'update-index', flag, 'app/app.vue'), put('app/app.vue', 'due')(cwd)),
        '- app/app.vue',
      ]),
    ])
  })

  it('il rimedio per i file nascosti a git, eseguito com’è scritto, li rende di nuovo visibili', () => {
    for (const flag of ['--assume-unchanged', '--skip-worktree']) {
      const home = mkdtempSync(join(tmpdir(), 'deploy-'))
      const cwd = join(home, 'progetto')
      try {
        put('app/app.vue', 'uno')(cwd)
        git(cwd, 'init', '--quiet')
        commitAll(cwd)
        git(cwd, 'update-index', flag, 'app/app.vue')
        const message = findTreeRefusal(readTreeState(cwd, { HOME: home })) ?? ''
        expect(message, flag).toContain(
          'File di cui git non guarda più le modifiche:\n- app/app.vue',
        )
        // Ogni comando tra apici inversi, con il nome del file al posto di `<file>`
        const commands = [...message.matchAll(/`git (update-index [^`]*<file>)`/g)].map(
          ([, command]) => command!.replace('<file>', 'app/app.vue').split(' '),
        )
        expect(commands.length, flag).toBeGreaterThan(0)
        for (const command of commands) git(cwd, ...command)
        expect(findTreeRefusal(readTreeState(cwd, { HOME: home })), flag).toBeNull()
      } finally {
        rmSync(home, { recursive: true, force: true })
      }
    }
  })

  it('si rifiuta con i file ignorati da git che il build legge', () => {
    expectRefusals([
      [put('.nuxtrc', 'setups.modulo="1"\napp.baseURL=/altro/\n'), /\.nuxtrc: app\.baseURL\n/],
      [put('.nuxtignore'), '- .nuxtignore'],
      ...['nitro.config.ts', '.nitrorc', '.config/nuxt.ts', 'nuxt.config.js', 'wrangler.json'].map(
        (file): [(cwd: string) => void, string] => [
          (cwd) => (writeFileSync(join(cwd, '.git/info/exclude'), `${file}\n`), put(file)(cwd)),
          `- ${file}`,
        ],
      ),
      // In una cartella del codice conta tutto: anche dentro una cartella ignorata per intero
      [put('server/api/debug.log'), '- server/api/debug.log'],
      [put('public/.cache/pagina.html'), '- public/.cache/pagina.html'],
      [put('app/.env.local', 'VITE_X=1'), '- app/.env.local'],
      // Ciò che sta in `public/` va online com'è: anche il file che macOS scrive aprendo la cartella,
      // con dentro i nomi di ciò che contiene
      [put('public/.DS_Store'), '- public/.DS_Store'],
      [put('public/immagini/.DS_Store'), '- public/immagini/.DS_Store'],
      [put('layers/tema/public/.DS_Store'), '- layers/tema/public/.DS_Store'],
      [
        (cwd) => (
          writeFileSync(join(cwd, '.git/info/exclude'), 'Thumbs.db\n'),
          put('public/Thumbs.db')(cwd)
        ),
        '- public/Thumbs.db',
      ],
      // Una cartella di configurazione ignorata per intero, e una cartella del codice che è un collegamento
      ...['.config/nitro.ts', 'nuxt.config/index.ts'].map(
        (file): [(cwd: string) => void, string] => [
          (cwd) => (
            writeFileSync(join(cwd, '.git/info/exclude'), `${file.split('/')[0]}/\n`),
            put(file)(cwd)
          ),
          `- ${file}`,
        ],
      ),
      [
        (cwd) => {
          writeFileSync(join(cwd, '.git/info/exclude'), 'layers\n')
          put('../altrove/grafica/nuxt.config.ts')(cwd)
          symlinkSync('../altrove', join(cwd, 'layers'))
        },
        '- layers\n',
      ],
    ])
  })

  it('si rifiuta con un collegamento che è in un commit, ma porta a file che non lo sono', () => {
    // Git registra dove porta un collegamento, non ciò che il build trova lì
    expectRefusals([
      [
        (cwd) => {
          put('../altrove/pagine/riservata.vue')(cwd)
          symlinkSync('../../altrove/pagine', join(cwd, 'app/pages'))
          commitAll(cwd)
        },
        /Collegamenti verso file che non sono in un commit:\n- app\/pages\n/,
        'copia',
      ],
      // Una cartella intera del codice che sta altrove
      [
        (cwd) => {
          put('../altrove/server/api/x.ts')(cwd)
          symlinkSync('../altrove/server', join(cwd, 'server'))
          commitAll(cwd)
        },
        '- server\n',
      ],
      // Nel progetto, ma verso un file che git ignora
      [
        (cwd) => {
          put('.env.testi')(cwd)
          symlinkSync('../.env.testi', join(cwd, 'app/testi.ts'))
          commitAll(cwd)
        },
        '- app/testi.ts\n',
      ],
      // Verso una cartella in un commit, con dentro un file ignorato
      [
        (cwd) => {
          put('comune/utile.ts')(cwd)
          put('comune/locale.log')(cwd)
          mkdirSync(join(cwd, 'server'))
          symlinkSync('../comune', join(cwd, 'server/utils'))
          commitAll(cwd)
        },
        '- server/utils\n',
      ],
      // Da `public/` va online anche il file che macOS scrive nella cartella a cui porta
      [
        (cwd) => {
          put('comune/logo.svg')(cwd)
          put('comune/.DS_Store')(cwd)
          mkdirSync(join(cwd, 'public'))
          symlinkSync('../comune', join(cwd, 'public/comune'))
          commitAll(cwd)
        },
        '- public/comune\n',
      ],
      // Un nome che per git sarebbe un modello resta un nome
      [
        (cwd) => {
          put('comune[1]/utile.ts')(cwd)
          put('comune[1]/locale.log')(cwd)
          mkdirSync(join(cwd, 'site'))
          symlinkSync('../comune[1]', join(cwd, 'site/dati'))
          commitAll(cwd)
        },
        '- site/dati\n',
      ],
      // Al posto di un file che leggono Wrangler, Yarn o il build, e ovunque nel progetto: ciò che è
      // in un commit si può rileggere, ciò a cui porta un collegamento no
      ...['wrangler.jsonc', 'package.json', 'tsconfig.json', '.yarnrc.yml', 'docs/appunti.md'].map(
        (file): [(cwd: string) => void, string] => [
          (cwd) => {
            put(`../altrove/${file}`)(cwd)
            mkdirSync(join(cwd, file, '..'), { recursive: true })
            symlinkSync(join(home(cwd), 'altrove', file), join(cwd, file))
            commitAll(cwd)
          },
          `- ${file}\n`,
        ],
      ),
    ])
  })

  it('non si rifiuta per un collegamento verso file in un commit', () => {
    const home = mkdtempSync(join(tmpdir(), 'deploy-'))
    const cwd = join(home, 'progetto')
    try {
      for (const file of ['app/app.vue', 'comune/testi/it.ts', 'docs/guida.md']) put(file)(cwd)
      put('node_modules/pacchetto/stile.css')(cwd)
      writeFileSync(join(cwd, '.gitignore'), IGNORED)
      // Una cartella e un file del progetto, che sono nello stesso commit. Il file di macOS lì dentro
      // non conta: da `app/` il build non lo copia
      put('comune/testi/.DS_Store')(cwd)
      symlinkSync('../comune/testi', join(cwd, 'app/testi'))
      symlinkSync('./app.vue', join(cwd, 'app/copia.vue'))
      // Anche da una cartella che non entra nel sito
      symlinkSync('./guida.md', join(cwd, 'docs/copia.md'))
      // Le dipendenze non si controllano: le fissa yarn.lock
      symlinkSync('../node_modules/pacchetto/stile.css', join(cwd, 'app/stile.css'))
      // Non porta a nulla: il build non ha niente da leggere
      symlinkSync('./manca.ts', join(cwd, 'app/rotto.ts'))
      git(cwd, 'init', '--quiet')
      commitAll(cwd)
      expect(findTreeRefusal(readTreeState(cwd, { HOME: home }))).toBeNull()
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('si rifiuta se la cartella non è un repository git', () => {
    expectRefusals([[(cwd) => rmSync(join(cwd, '.git'), { recursive: true }), 'git status']])
  })

  it('lo script si ferma prima di costruire e di toccare l’output precedente', () => {
    withFakeProject({ '.output/server/vecchio.mjs': 'x' }, (deploy, cwd) => {
      put('appunti.txt')(cwd)
      // Una variabile che indica a git un'altra cartella, qui pulita, non deve ingannarlo
      const other = mkdtempSync(join(tmpdir(), 'deploy-'))
      try {
        git(other, 'init', '--quiet')
        const elsewhere = { GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other }
        for (const shell of [undefined, elsewhere]) {
          const { stderr, ...result } = deploy(shell)
          expect(result, stderr).toEqual({ status: 1, yarn: null, wrangler: null })
          expect(stderr).toContain('- appunti.txt')
          expect(existsSync(join(cwd, '.output/server/vecchio.mjs'))).toBe(true)
        }
      } finally {
        rmSync(other, { recursive: true, force: true })
      }
    })
  })

  it('non si rifiuta per ciò che non cambia il sito', () => {
    const harmless = {
      // Li scrivono Nuxt con `yarn test`, macOS, e chi configura il proprio computer
      ...{ '.nuxtrc': 'setups.@nuxt/test-utils="4.5.0"\n', 'app/.DS_Store': 'x' },
      // Fuori da `public/` il build non lo copia da nessuna parte
      ...{ '.DS_Store': 'x', 'server/api/.DS_Store': 'x', 'docs/.DS_Store': 'x' },
      ...{ '.env': 'R2_ACCOUNT_ID=x\n', '.nuxt/tipi.d.ts': 'x', '.output/server/vecchio.mjs': 'x' },
      ...{ 'errori.log': 'x', '../.nuxtrc': 'telemetry.enabled=false\n' },
    }
    withFakeProject(harmless, (deploy) => {
      const { status, stderr, wrangler } = deploy()
      expect(status, stderr).toBe(0)
      expect(wrangler).not.toBeNull()
    })
  })

  it('si rifiuta anche con un .nuxtrc personale, che Nuxt legge in ogni progetto, senza mostrarlo', () => {
    expectRefusals([
      [put('../.nuxtrc', 'site.url=https://altro.example\n'), /- ~\/\.nuxtrc: site\.url\n/],
      [put('../.config/.nuxtrc', 'site.url=x\n'), /- ~\/\.config\/\.nuxtrc: site\.url\n/],
    ])
  })

  it('trova il .nuxtrc di una cartella superiore: da un worktree Nuxt legge quello del repository', () => {
    expectRefusals([
      [
        (cwd) => {
          // Come .claude/worktrees/<nome>: qui dentro `.git` è un file, e per Nuxt il progetto è fuori
          put('../.git/config', '')(cwd)
          put('../.nuxtrc', 'app.baseURL=/altro/\n')(cwd)
        },
        /app\.baseURL/,
      ],
    ])
    const root = mkdtempSync(join(tmpdir(), 'deploy-'))
    const cwd = join(root, 'a/b/progetto')
    try {
      put('app/app.vue')(cwd)
      git(cwd, 'init', '--quiet')
      commitAll(cwd)
      writeFileSync(join(root, 'a/.nuxtrc'), 'app.baseURL=/altro/\n')
      const message = findTreeRefusal(readTreeState(cwd, { HOME: join(root, 'casa') }))
      expect(message).toContain(`- ${join('..', '..', '.nuxtrc')}: app.baseURL`)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('con molti file ne elenca una parte, e dice quanti ne restano', () => {
    const changes = Array.from({ length: 25 }, (_, index) => `?? file-${index}`)
    const message = findTreeRefusal({ changes, hidden: [], ignored: [], links: [], nuxtrc: {} })
    expect(message).toContain('- … e altri 5')
    expect(message).not.toContain('file-20')
    expect(
      findTreeRefusal({ changes: [], hidden: [], ignored: [], links: [], nuxtrc: {} }),
    ).toBeNull()
  })

  it('legge .nuxtrc come lo legge Nuxt', async () => {
    const rc9 = createRequire(resolveC12()).resolve('rc9')
    const { parse } = (await import(pathToFileURL(rc9).href)) as {
      parse: (text: string) => Record<string, unknown>
    }
    for (const text of [
      ...['app.baseURL=/x/', '  spazio = 1', 'a=1\r\nb=2', '# nota=1', '; nota=1', 'modules[]=x'],
      ...['senza uguale', 'solo=', '"a"=1', '﻿ssr=false', 'setups.x=1\nssr=false', 'telemetryX=1'],
    ]) {
      const read = Object.keys(parse(text)).filter((key) => key !== 'setups')
      expect(nuxtrcSettings(text).length > 0, text).toBe(read.length > 0)
    }
    // rc9 non ha commenti: per lui questo è un nome, ma nessuno lo legge
    expect(nuxtrcSettings('#app.baseURL=/x/')).toEqual([])
  })
})

describe('vie documentate per pubblicare', () => {
  const files = [
    'README.md',
    'AGENTS.md',
    ...readdirSync('docs')
      .filter((file) => file.endsWith('.md'))
      .map((file) => `docs/${file}`),
  ]

  it('nessun comando pubblica senza passare da yarn deploy', () => {
    const commands = files.flatMap((file) =>
      [
        ...readFileSync(file, 'utf8').matchAll(/(?:npx|yarn) (?:dlx )?wrangler(?:@\S+)? [^\n`]*/g),
      ].flatMap(([line]) => findSiteDeploys(line).map((command) => `${file}: ${command}`)),
    )
    expect(commands).toEqual([])
    expect(readFileSync('docs/DEPLOY.md', 'utf8')).toContain('yarn deploy --env preview')
  })
})
