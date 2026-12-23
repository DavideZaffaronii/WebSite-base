import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { failureMessage, planDeploy, runDeploy, type Step } from '../../../scripts/lib/deploy.ts'
import { listEnvironments, readPublishedPaths } from '../../../scripts/lib/read-wrangler.ts'

const environments = ['production', 'preview']
const plan = (args: string[] = [], env: Record<string, string | undefined> = {}) =>
  planDeploy(args, env, environments)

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
    const direct = Object.entries(scripts).filter(([, command]) => /wrangler deploy/.test(command))
    expect(direct).toEqual([])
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
      [...readFileSync(file, 'utf8').matchAll(/(?:npx|yarn) wrangler deploy[^\n`]*/g)].map(
        ([command]) => `${file}: ${command}`,
      ),
    )
    expect(commands.filter((command) => !command.includes('--dry-run'))).toEqual([])
    expect(readFileSync('docs/DEPLOY.md', 'utf8')).toContain('yarn deploy --env preview')
  })
})
