import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const readJson = (file: string) =>
  JSON.parse(readFileSync(file, 'utf8')) as { packageManager?: string; version?: string }

describe('Yarn', () => {
  it('è fissato con versione e hash: Corepack rifiuta un file diverso da quello verificato', () => {
    // `corepack use yarn@<versione>` scrive entrambi: vedi docs/BASE-COMUNE.md#aggiornare-yarn
    expect(readJson('package.json').packageManager).toMatch(
      /^yarn@\d+\.\d+\.\d+\+sha512\.[0-9a-f]{128}$/,
    )
  })
})

/** La cartella da cui `name` viene caricato dal codice in `from`: la più vicina, risalendo */
function packageDir(from: string, name: string): string {
  const candidate = join(from, 'node_modules', name)
  if (existsSync(join(candidate, 'package.json'))) return candidate
  if (dirname(from) === from) throw new Error(`${name} non trovato`)
  return packageDir(dirname(from), name)
}

describe('pacchetti di Nuxt importati senza dichiararli', () => {
  const root = resolve('.')
  const server = packageDir(packageDir(root, 'nuxt'), '@nuxt/nitro-server')

  // Se fallisce dopo un aggiornamento: docs/BASE-COMUNE.md#h3-nuxtkit-e-nitropack-non-dichiarati
  it.each([
    ['h3', packageDir(server, 'nitropack')],
    ['nitropack', server],
    ['@nuxt/kit', packageDir(root, 'nuxt')],
  ])('%s: il nostro codice usa la stessa copia di Nuxt', (name, user) => {
    const [ours, theirs] = [packageDir(root, name), packageDir(user, name)]
    expect(`${ours} ${readJson(join(ours, 'package.json')).version}`).toBe(
      `${theirs} ${readJson(join(theirs, 'package.json')).version}`,
    )
  })
})
