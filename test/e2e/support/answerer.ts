/** Chi deve rispondere a ciò che la base affida al Worker, e con quale `Cache-Control`. */
import { BASE_WORKER_NAME } from '../../../scripts/lib/template-values.ts'
import type { E2eInstance } from '../../../scripts/lib/e2e-setup.ts'
import { site } from '../../../site/site.ts'
import { readAnswerer, readDeclaredCache, type Answerer } from '../../helpers/answerer.ts'
import { expect } from './fixtures.ts'
import { WORKERS } from './routes.ts'

const isBase = site.workerName === BASE_WORKER_NAME

export const outputOf = (name: E2eInstance['name']) =>
  WORKERS.find(([worker]) => worker === name)![1]

/**
 * Per una pagina o un redirect che nella base crea il Worker e che un progetto può aver reso statico
 * (`alternative`). Quale dei due casi vale lo dice il build. Nella base non c'è scelta: se uno di questi
 * indirizzi diventasse un file, i test non proverebbero più le risposte del Worker.
 */
export function workerUnlessStatic(
  name: E2eInstance['name'],
  path: string,
  alternative: Exclude<Answerer, 'worker'> = 'file',
): Answerer {
  const answerer = readAnswerer(outputOf(name), path)
  const allowed = isBase ? ['worker'] : ['worker', alternative]
  expect(allowed, `${path}: chi risponde secondo il build`).toContain(answerer)
  return answerer
}

/**
 * Intestazioni attese da ognuno, se la route non dichiara un `Cache-Control`. Le altre due distinguono
 * chi ha risposto davvero: un file ha sempre un `etag`, una riga di `_redirects` non ha contenuto,
 * mentre quello del Worker è HTML. Una risposta che arriva dalla strada sbagliata non passa mai, neanche
 * se per caso ha il valore di cache dell'altra.
 */
export const UNDECLARED_CACHE = {
  worker: { 'cache-control': 'no-store', hasEtag: false, isHtml: true },
  file: { 'cache-control': 'public, max-age=0, must-revalidate', hasEtag: true, isHtml: true },
  redirects: { 'cache-control': undefined, hasEtag: false, isHtml: false },
} as const satisfies Record<Answerer, object>

/**
 * Ciò che deve avere la risposta di `answerer`. Un progetto può dichiarare un `Cache-Control` in
 * `routeRules`, anche per tutte le pagine insieme (`/it/**`): Nitro lo scrive in `_headers`, e vale per
 * i file, per le righe di `_redirects` e per ciò che crea il Worker. Allora il valore atteso è quello, e
 * non il predefinito. La base non ne dichiara per questi indirizzi: qui il predefinito è l'unico ammesso.
 */
export function expectedCache(name: E2eInstance['name'], path: string, answerer: Answerer) {
  const declared = readDeclaredCache(outputOf(name), path)
  if (isBase) expect(declared, `${path}: Cache-Control in _headers`).toBeUndefined()
  const undeclared = UNDECLARED_CACHE[answerer]
  return { ...undeclared, 'cache-control': declared ?? undeclared['cache-control'] }
}

/** Per una pagina che è un file */
export const expectedFileCache = (name: E2eInstance['name'], path: string) =>
  expectedCache(name, path, 'file')

/** Le stesse voci lette da una risposta */
export const cacheOf = (headers: Record<string, string>) => ({
  'cache-control': headers['cache-control'],
  hasEtag: 'etag' in headers,
  isHtml: headers['content-type']?.startsWith('text/html') ?? false,
})
