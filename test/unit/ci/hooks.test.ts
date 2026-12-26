import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/**
 * Il vero lefthook, con il vero lefthook.yml, in un repository di prova che fa `git push` in una cartella
 * accanto. Al posto di `yarn` c'è un comando finto, che annota come è stato chiamato: un controllo dei
 * tipi vero durerebbe un minuto, e lo esegue già `yarn typecheck`.
 */
describe('hook pre-push', () => {
  let root: string
  let repo: string
  const calls = () => {
    try {
      return readFileSync(join(root, 'calls'), 'utf8').trim().split('\n')
    } catch {
      return []
    }
  }

  function run(command: string, args: string[], extraEnv: Record<string, string> = {}) {
    // Le variabili di git valgono solo per il repository da cui arrivano
    const inherited = Object.entries(process.env).filter(
      ([name]) => !/^(?:GIT_|LEFTHOOK)/.test(name) && name !== 'CI',
    )
    return spawnSync(command, args, {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...Object.fromEntries(inherited),
        PATH: [join(root, 'bin'), resolve('node_modules/.bin'), process.env.PATH].join(delimiter),
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        ...extraEnv,
      },
    })
  }
  const identity = ['-c', 'user.name=Prova', '-c', 'user.email=prova@example.com']
  const push = (extraEnv = {}) => run('git', ['push', '--set-upstream', 'origin', 'main'], extraEnv)
  const pushed = () => run('git', ['ls-remote', 'origin', 'main']).stdout.trim() !== ''

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'hooks-'))
    repo = join(root, 'repo')
    mkdirSync(repo)
    mkdirSync(join(root, 'bin'))
    writeFileSync(
      join(root, 'bin/yarn'),
      `#!/bin/sh\necho "$*" >> "${join(root, 'calls')}"\nexit "\${FAKE_YARN_STATUS:-0}"\n`,
      { mode: 0o755 },
    )
    copyFileSync('lefthook.yml', join(repo, 'lefthook.yml'))
    writeFileSync(join(repo, 'usato.ts'), 'export const usato = 1\n')
    for (const args of [
      ['init', '--quiet', '--bare', join(root, 'remote.git')],
      ['init', '--quiet', '--initial-branch=main'],
      ['remote', 'add', 'origin', join(root, 'remote.git')],
      ['add', '.'],
      // Prima di installare gli hook: qui si prova solo il push
      [...identity, 'commit', '--quiet', '--message', 'test'],
    ]) {
      expect(run('git', args).status, args.join(' ')).toBe(0)
    }
    expect(run('lefthook', ['install']).status).toBe(0)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('un errore di tipo ferma il push', () => {
    expect(push({ FAKE_YARN_STATUS: '1' }).status).not.toBe(0)
    expect(calls()).toEqual(['typecheck'])
    expect(pushed()).toBe(false)
  })

  it('controlla anche un push che elimina soltanto file: è un modo tipico di rompere i tipi', () => {
    expect(push().status).toBe(0)
    const before = run('git', ['ls-remote', 'origin', 'main']).stdout
    expect(run('git', ['rm', '--quiet', 'usato.ts']).status).toBe(0)
    // Solo il push interessa: qui i controlli del commit non ci sono
    const commit = [...identity, 'commit', '--quiet', '--message', 'test: remove a file']
    expect(run('git', commit, { LEFTHOOK: '0' }).status).toBe(0)

    expect(push({ FAKE_YARN_STATUS: '1' }).status).not.toBe(0)
    expect(calls()).toEqual(['typecheck', 'typecheck'])
    expect(run('git', ['ls-remote', 'origin', 'main']).stdout).toBe(before)
  })

  it('senza errori il push riesce', () => {
    const result = push()
    expect(result.status, result.stderr).toBe(0)
    expect(calls()).toEqual(['typecheck'])
    expect(pushed()).toBe(true)
  })

  it('in un’emergenza si salta solo questo controllo, come dice docs/BASE-COMUNE.md', () => {
    const documented = /\bLEFTHOOK_EXCLUDE=(\w+) git push\b/.exec(
      readFileSync('docs/BASE-COMUNE.md', 'utf8'),
    )
    expect(documented).not.toBeNull()
    const result = push({ FAKE_YARN_STATUS: '1', LEFTHOOK_EXCLUDE: documented![1] })
    expect(result.status, result.stderr).toBe(0)
    expect(calls()).toEqual([])
    expect(pushed()).toBe(true)
  })
})
