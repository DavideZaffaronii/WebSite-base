import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AwsClient } from 'aws4fetch'
import { getPlatformProxy } from 'wrangler'

export const KEY_PREFIX = 'img/'
/** Il nome contiene l'hash del contenuto: un file non cambia mai, quindi può restare in cache */
const CACHE_CONTROL = 'public, max-age=31536000, immutable'

export interface MediaStore {
  description: string
  list: () => Promise<string[]>
  put: (key: string, body: Buffer, contentType: string) => Promise<void>
  remove: (key: string) => Promise<void>
  close: () => Promise<void>
}

/** Bucket emulato da Wrangler: lo stesso che leggono `yarn dev`, `yarn preview` e gli e2e. */
export async function openLocalStore(stateDir: string, bucketName: string): Promise<MediaStore> {
  // Configurazione minima, con il solo bucket: quella vera farebbe avviare anche il resto
  const dir = mkdtempSync(join(tmpdir(), 'media-sync-'))
  const configPath = join(dir, 'wrangler.json')
  writeFileSync(
    configPath,
    JSON.stringify({
      name: 'media-sync',
      compatibility_date: '2026-12-01',
      r2_buckets: [{ binding: 'MEDIA', bucket_name: bucketName, jurisdiction: 'eu' }],
    }),
  )
  const { env, dispose } = await getPlatformProxy<Pick<Env, 'MEDIA'>>({
    configPath,
    // `wrangler dev --persist-to X` salva in X/v3; qui il percorso va indicato per intero
    persist: { path: resolve(stateDir, 'v3') },
  })
  const bucket = env.MEDIA
  return {
    description: `bucket locale (${stateDir})`,
    async list() {
      const keys: string[] = []
      let cursor: string | undefined
      do {
        const page = await bucket.list({ prefix: KEY_PREFIX, ...(cursor && { cursor }) })
        keys.push(...page.objects.map(({ key }) => key))
        cursor = page.truncated ? page.cursor : undefined
      } while (cursor)
      return keys
    },
    async put(key, body, contentType) {
      await bucket.put(key, new Uint8Array(body), {
        httpMetadata: { contentType, cacheControl: CACHE_CONTROL },
      })
    },
    remove: (key) => bucket.delete(key),
    async close() {
      await dispose()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export interface RemoteOptions {
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
}

const decodeXml = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')

const readTag = (xml: string, tag: string) => {
  const [, value] = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml) ?? []
  return value === undefined ? null : decodeXml(value)
}

/**
 * Bucket vero, tramite l'API compatibile S3: è l'unica che accetta credenziali limitate a un solo
 * bucket (docs/IMMAGINI.md).
 */
export function openRemoteStore(options: RemoteOptions): MediaStore {
  const { endpoint, bucket, accessKeyId, secretAccessKey } = options
  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: 's3',
    region: 'auto',
    retries: 3,
  })
  const url = (key = '') => `${endpoint}/${bucket}${key && `/${key}`}`

  async function send(action: string, target: string, init: RequestInit = {}): Promise<string> {
    const response = await client.fetch(target, init)
    const text = await response.text()
    if (response.ok) return text
    // Mai le intestazioni: contengono la firma. Il codice S3 basta a capire il problema
    const code = readTag(text, 'Code') ?? 'errore sconosciuto'
    const hint =
      response.status === 403
        ? ' Controlla in .env le credenziali R2 e che il token sia limitato a questo bucket.'
        : ''
    throw new Error(`R2: ${action} non riuscito (HTTP ${response.status}, ${code}).${hint}`)
  }

  return {
    description: `bucket R2 "${bucket}"`,
    async list() {
      const keys: string[] = []
      let token: string | null = null
      do {
        const query = new URLSearchParams({ 'list-type': '2', prefix: KEY_PREFIX })
        if (token) query.set('continuation-token', token)
        const xml = await send('elenco', `${url()}?${query}`)
        keys.push(...[...xml.matchAll(/<Key>([^<]*)<\/Key>/g)].map(([, key]) => decodeXml(key!)))
        token =
          readTag(xml, 'IsTruncated') === 'true' ? readTag(xml, 'NextContinuationToken') : null
      } while (token)
      return keys
    },
    async put(key, body, contentType) {
      await send(`caricamento di ${key}`, url(key), {
        method: 'PUT',
        body: new Uint8Array(body),
        headers: { 'Content-Type': contentType, 'Cache-Control': CACHE_CONTROL },
      })
    },
    async remove(key) {
      await send(`eliminazione di ${key}`, url(key), { method: 'DELETE' })
    },
    close: () => Promise.resolve(),
  }
}
