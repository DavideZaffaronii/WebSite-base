import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { failureMessage, planDeploy } from '../../../scripts/lib/deploy.ts'
import { listEnvironments } from '../../../scripts/lib/read-wrangler.ts'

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

  it('senza la variabile, o con la variabile vuota, costruisce e poi pubblica in produzione', () => {
    for (const env of [{}, { ALLOW_EXAMPLE_DATA: '' }, { ALLOW_EXAMPLE_DATA: undefined }]) {
      expect(plan([], env)).toEqual({
        ok: true,
        steps: [
          ['yarn', 'build'],
          ['wrangler', 'deploy', '--env', 'production'],
        ],
      })
    }
  })

  it.each([[['--env', 'preview']], [['--env=preview']]])(
    'con %j pubblica l’anteprima, con gli stessi controlli',
    (args) => {
      expect(plan(args)).toMatchObject({
        steps: [
          ['yarn', 'build'],
          ['wrangler', 'deploy', '--env', 'preview'],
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
