import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  emptyVariables,
  fillGeneratedValues,
  generatedNames,
  variableNames,
} from '../../../scripts/lib/dev-vars.ts'
import { readWranglerConfigs } from '../../../scripts/lib/read-wrangler.ts'

const example = readFileSync('.dev.vars.example', 'utf8')

describe('.dev.vars', () => {
  it('l’esempio contiene tutti i segreti richiesti e nessun valore', () => {
    const required = Object.values(readWranglerConfigs()).flatMap(
      ({ secrets }) => secrets?.required ?? [],
    )
    expect(variableNames(example)).toEqual(expect.arrayContaining([...new Set(required)]))
    expect(example.split('\n').filter((line) => /^[A-Z_0-9]+=./.test(line))).toEqual([])
  })

  it('genera solo i valori segnati, tutti diversi', () => {
    let count = 0
    const content = fillGeneratedValues(example, () => `valore-${++count}`)
    expect(content).toMatch(/^ALTCHA_HMAC_KEY=valore-\d+$/m)
    expect(content).toMatch(/^LOG_HMAC_KEY=valore-\d+$/m)
    expect(count).toBe(generatedNames(example).length)
    expect(content).toMatch(/^BREVO_API_KEY=$/m)
    const [first, second] = [fillGeneratedValues(example), fillGeneratedValues(example)]
    expect(first === second).toBe(false)
  })

  it('distingue le variabili vuote e quelle da generare', () => {
    expect(emptyVariables('A=\nB=x\n# C=\nD= ')).toEqual(['A', 'D'])
    expect(generatedNames('# @generate\nA=\nB=\n# commento\n# @generate\nC=')).toEqual(['A', 'C'])
    // Un progetto può aggiungerne altre
    expect(generatedNames(example)).toEqual(
      expect.arrayContaining(['ALTCHA_HMAC_KEY', 'LOG_HMAC_KEY']),
    )
  })

  it('non sostituisce un valore già presente', () => {
    expect(fillGeneratedValues('# @generate\nA=x\nB=', () => 'nuovo')).toBe('# @generate\nA=x\nB=')
  })
})

describe('.claude/settings.json', () => {
  const { permissions } = JSON.parse(readFileSync('.claude/settings.json', 'utf8')) as {
    permissions: { deny: string[] }
  }
  const patterns = (tool: string) =>
    permissions.deny
      .filter((rule) => rule.startsWith(`${tool}(`))
      .map((rule) => rule.slice(tool.length + 1, -1))
  const toRegExp = (pattern: string) =>
    new RegExp(
      `^${pattern
        .split('*')
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('[^/]*')}$`,
    )
  /** Come in un .gitignore: vale l'ultima regola che corrisponde, e `!` riapre ciò che le altre chiudono */
  const isReadDenied = (path: string) =>
    patterns('Read').reduce((denied, pattern) => {
      const isException = pattern.startsWith('!')
      const name = pattern.replace(/^!/, '').replace(/^\*\*\//, '')
      return toRegExp(name).test(path.split('/').at(-1)!) ? !isException : denied
    }, false)
  /** Stesse regole di Claude Code: `*` vale qualunque testo, il resto è letterale */
  const isBashDenied = (command: string) =>
    patterns('Bash').some((pattern) =>
      new RegExp(
        `^${pattern
          .split(/(?<!\\)\*/)
          .map((part) => part.replaceAll('\\*', '*').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('.*')}$`,
      ).test(command),
    )

  it('non usa un segno che Claude Code legge al contrario', () => {
    // `[!e]` per lui vale "! oppure e", non "tutto tranne e": con `.env.[!e]*` leggeva `.env.local` e
    // rifiutava `.env.example`. Provato con la versione 2.1.341, su file finti
    for (const pattern of patterns('Read')) expect(pattern).not.toContain('[')
  })

  it('vieta di leggere i file dei segreti ma non gli esempi', () => {
    const secrets = ['', '.production', '.local', '.e2e', '.e', '.example.local', '.yarn', '.bak']
    for (const path of [
      ...secrets.flatMap((suffix) => [`.dev.vars${suffix}`, `.env${suffix}`]),
      '.envrc',
      'app/.env.e2e',
      'a/b.pem',
      'k.p8',
      'k.key',
    ]) {
      expect(isReadDenied(path), path).toBe(true)
    }
    for (const path of ['.dev.vars.example', '.env.example', 'app/.env.example', 'package.json']) {
      expect(isReadDenied(path), path).toBe(false)
    }
  })

  it('vale anche per i comandi più comuni da terminale', () => {
    for (const command of [
      'cat .dev.vars',
      'cat ./.dev.vars | head',
      'grep KEY .env',
      'head -1 .env.local',
      'cat "chiavi/AuthKey.p8"'.replaceAll('"', ''),
      'cat .dev.vars*',
      'cat .dev.vars.*',
      'cat .env*',
      'grep -h KEY .env.*',
      'source .env.e2e',
      '. ./.dev.vars.e2e',
      'printenv',
      'printenv ALTCHA_HMAC_KEY',
      'env',
    ]) {
      expect(isBashDenied(command), command).toBe(true)
    }
    for (const command of [
      'cat .dev.vars.example',
      'cat .env.example',
      'yarn setup:dev',
      'env CI=1 yarn test',
    ]) {
      expect(isBashDenied(command), command).toBe(false)
    }
  })
})
