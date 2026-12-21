/**
 * Tipi di Cloudflare usati da shared/types/worker-env.d.ts (generato da `yarn cf:types`).
 * Si importano da @cloudflare/workers-types, invece di includere quelli completi generati da
 * Wrangler, perché questi ultimi ridefiniscono `Element` e altri tipi globali del browser e
 * rompono il controllo dei tipi dei componenti Vue.
 */
import type * as CF from '@cloudflare/workers-types'

declare global {
  type D1Database = CF.D1Database
  type DurableObjectNamespace<T extends CF.Rpc.DurableObjectBranded | undefined = undefined> =
    CF.DurableObjectNamespace<T>
  type Fetcher = CF.Fetcher
  type KVNamespace = CF.KVNamespace
  type Queue = CF.Queue
  type R2Bucket = CF.R2Bucket
  type RateLimit = CF.RateLimit
}
