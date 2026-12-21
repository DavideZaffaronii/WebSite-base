import { readFileSync } from 'node:fs'
import { matchesGlob } from 'node:path'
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
  const isReadDenied = (path: string) =>
    patterns('Read').some((pattern) => matchesGlob(path, pattern))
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

  it('vieta di leggere i file dei segreti ma non gli esempi', () => {
    for (const path of [
      '.dev.vars',
      '.dev.vars.production',
      '.env',
      '.env.local',
      'a/b.pem',
      'k.p8',
      'k.key',
    ]) {
      expect(isReadDenied(path), path).toBe(true)
    }
    for (const path of ['.dev.vars.example', '.env.example', 'package.json']) {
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
