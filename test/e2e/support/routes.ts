/**
 * Route del Worker lette dall'output compilato: comprendono da sole quelle di un progetto e quelle che
 * i moduli registrano per conto loro.
 */
import { readFileSync } from 'node:fs'
import type { E2eInstance } from '../../../scripts/lib/e2e-setup.ts'

export const WORKERS: readonly (readonly [name: E2eInstance['name'], output: string])[] = [
  ['main', '.output'],
  ['variant', '.output-variant'],
  ['production', '.output'],
]

export interface Route {
  path: string
  /** Assente se la route risponde a ogni metodo */
  method?: string
}

export function readRoutes(output: string): Route[] {
  const table = readFileSync(`${output}/server/chunks/nitro/nitro.mjs`, 'utf8')
  // Il gestore, tra il percorso e il metodo, può essere un'intera funzione scritta sul posto
  return table
    .split(/\{\s*route:\s*(?=")/)
    .slice(1)
    .flatMap((entry) => {
      const path = /^"(\/[^"]*)"/.exec(entry)?.[1]
      const method = /\bmethod:\s*(?:"(\w+)"|void 0|undefined)\s*\}/.exec(entry)?.[1]
      return path ? [{ path, ...(method && { method: method.toUpperCase() }) }] : []
    })
}

/** Un indirizzo vero al posto dei parametri: `/api/ordini/:id` → `/api/ordini/inesistente` */
export const fillParams = (path: string, value = 'inesistente') =>
  path.replace(/\*\*(?::\w+)?|:\w+/g, () => value)

const encode = (char: string) => `%${char.charCodeAt(0).toString(16)}`

/** Lo stesso indirizzo scritto in modi insoliti: barre, maiuscole, codifiche, query */
export const unusualForms = (path: string) => [
  path,
  ...[`${path}/`, `${path}//`, `/${path}`, `/${path}/`, path.toUpperCase()],
  ...[path.replace(/\.\w+$/, ''), `${path}.json`, `${path}/_payload.json`],
  // Il primo carattere codificato: dopo la decodifica è lo stesso indirizzo
  ...['', '/'].map((end) => path.replace(/^\/(.)/, (_, char: string) => `/${encode(char)}`) + end),
  ...['%2F', '%3Fa=1', '/%3Fa', '%23a', '%00', '%FF', '%3F%FF', '/..%2F..%2Fa'].map(
    (end) => path + end,
  ),
  ...['?a=1', '/?canonical', '?a=%FF', '/?__proto__[a]=1'].map((end) => path + end),
]

/** A gruppi: una alla volta, centinaia di richieste durerebbero mezzo minuto. */
export async function inGroups<T>(items: readonly T[], run: (item: T) => Promise<void>) {
  for (let start = 0; start < items.length; start += 10) {
    await Promise.all(items.slice(start, start + 10).map(run))
  }
}
