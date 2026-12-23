/** Controlli sull'output di `yarn build`. Li esegue `yarn test:e2e`, dopo il build. */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { variableNames } from '../../scripts/lib/dev-vars.ts'
import { findDurableClasses } from '../../scripts/lib/durable-classes.ts'
import { limits } from '../../site/limits.ts'
import { limits as variantLimits } from '../fixtures/site-variant/limits.ts'
import { FIXTURE_CACHED } from '../fixtures/site-variant/names.ts'
import { site } from '../../site/site.ts'

const read = (dir: string, pattern = /./) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter(
      (file) => /\.(?:m?js|css|html|json|txt|xml)$|_headers$/.test(file) && pattern.test(file),
    )
    .map((file) => ({ file, content: readFileSync(join(dir, file), 'utf8') }))

const containing = (files: { file: string; content: string }[], text: string | RegExp) =>
  files
    .filter(({ content }) =>
      typeof text === 'string' ? content.includes(text) : text.test(content),
    )
    .map(({ file }) => file)

const server = read('.output/server', /\.mjs$/)
const client = read('.output/public')

describe('Worker', () => {
  it('esporta tutte le classi Durable Object', () => {
    const entry = readFileSync('.output/server/index.mjs', 'utf8')
    const exported = [...entry.matchAll(/export\s*\{([^}]*)\}/g)].map(([, names]) => names).join()
    const classes = findDurableClasses('.')
    expect(classes.length).toBeGreaterThan(0)
    for (const { className } of classes) expect(exported).toMatch(new RegExp(`\\b${className}\\b`))
  })

  it('non contiene l’archivio in memoria di `yarn dev`', () => {
    expect(containing(server, /node:sqlite|DatabaseSync/)).toEqual([])
  })

  it('una regola `swr` non lascia chiavi ripetute, che fermerebbero `yarn cf:check`', () => {
    const variant = read('.output-variant/server', /\.mjs$/)
    expect(containing(variant, FIXTURE_CACHED)).not.toEqual([])
    const repeated = /\bpayload:\s*(?:!0|true),\s*payload:/
    for (const files of [server, variant]) expect(containing(files, repeated)).toEqual([])
  })

  it('contiene l’elenco dei domini usa e getta solo se è attivo', () => {
    const found = containing(server, 'mailinator')
    expect(found.length > 0).toBe(limits.emailDomain.blockDisposable)
    // Nel build alternativo dei test è acceso (test/fixtures/site-variant/limits.ts)
    expect(variantLimits.emailDomain.blockDisposable).toBe(true)
    expect(containing(read('.output-variant/server', /\.mjs$/), 'mailinator')).not.toEqual([])
  })
})

describe('file pubblici', () => {
  it('nessun segreto, né il suo nome, finisce nel browser', () => {
    const names = variableNames(readFileSync('.dev.vars.example', 'utf8'))
    expect(names).toContain('ALTCHA_HMAC_KEY')
    for (const name of names) expect(containing(client, name), name).toEqual([])
    // I valori non vengono mai mostrati, nemmeno se il test fallisce
    const values = readFileSync('.dev.vars', 'utf8')
      .split('\n')
      .map((line) => /^\w+=["']?(.+?)["']?$/.exec(line)?.[1] ?? '')
      .filter((value) => value.length >= 8)
    expect(values.length).toBeGreaterThan(0)
    const leaks = [...client, ...server].filter(({ content }) =>
      values.some((value) => content.includes(value)),
    )
    expect(leaks.map(({ file }) => file)).toEqual([])
  })

  it('nessun dato interno: limiti, mittente, destinatario del form', () => {
    for (const text of ['dailyCap', 'maxBodyBytes', site.email.sender.address, 'dns-query']) {
      expect(containing(client, text), text).toEqual([])
    }
  })

  it('nessuna source map e nessun riferimento a CDN o font esterni', () => {
    expect(
      readdirSync('.output/public', { recursive: true }).filter((file) =>
        String(file).endsWith('.map'),
      ),
    ).toEqual([])
    expect(containing(client, /fonts\.(?:googleapis|gstatic)/)).toEqual([])
    // Un servizio dichiarato in site/site.ts può stare su una CDN: solo il suo indirizzo è ammesso
    const declared = site.thirdPartyServices
      .flatMap(({ csp }) => Object.values(csp).flat())
      .map((origin) => origin.replaceAll('.', String.raw`\.`).replace('*', String.raw`[\w.-]+`))
    const known = new RegExp(`(?:${['(?!)', ...declared].join('|')})(?![\\w.-])`, 'g')
    const others = client.map(({ file, content }) => ({
      file,
      content: content.replace(known, ''),
    }))
    expect(containing(others, /cdn\.jsdelivr|unpkg\.com|cdnjs\./)).toEqual([])
  })

  it('gli indirizzi *.workers.dev dell’anteprima non sono indicizzabili', () => {
    const headers = readFileSync('.output/public/_headers', 'utf8')
    expect(headers).toContain('https://:worker.:account.workers.dev/*\n  X-Robots-Tag: noindex')
  })

  it('Zod non pesa sul caricamento iniziale', () => {
    const page = readFileSync('.output/public/it.html', 'utf8')
    const initial = [...page.matchAll(/\/_nuxt\/([\w-]+\.js)/g)].map(([, file]) => file!)
    expect(initial.length).toBeGreaterThan(0)
    for (const file of initial) {
      const content = readFileSync(join('.output/public/_nuxt', file), 'utf8')
      expect(content, file).not.toContain('unrecognized_keys')
    }
  })
})
