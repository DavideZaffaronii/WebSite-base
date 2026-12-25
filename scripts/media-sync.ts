/**
 * `yarn media:sync`: prepara le immagini di `media/` e le carica su R2. Guida: docs/IMMAGINI.md.
 *
 *   yarn media:sync                  bucket locale, per lo sviluppo
 *   yarn media:sync --remote         bucket di produzione (--env preview per l'anteprima)
 *   --dry-run                        mostra cosa farebbe, senza scrivere nulla
 *   --prune [--yes]                  elimina dal bucket le immagini tolte dal manifest
 *   --seed                           riempie il bucket locale per i test, senza toccare il manifest
 *   --source <cartella>              cartella delle sorgenti (default: media)
 *   --persist-to <cartella>          stato locale di Wrangler (default: .wrangler/state)
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { resolveSiteDir } from '../modules/site/load.ts'
import { mediaManifestSchema } from '../shared/site/media-schema.ts'
import { openLocalStore, openRemoteStore, type MediaStore } from './lib/media/store.ts'
import { pruneMedia, seedMedia, syncMedia } from './lib/media/sync.ts'
import { listEnvironments, readWranglerConfigs } from './lib/read-wrangler.ts'
import { LOCAL_ENV } from './lib/wrangler-config.ts'

const { values: args } = parseArgs({
  options: {
    remote: { type: 'boolean', default: false },
    env: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    prune: { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
    seed: { type: 'boolean', default: false },
    source: { type: 'string', default: 'media' },
    'persist-to': { type: 'string', default: '.wrangler/state' },
  },
})

/** Credenziali di chi pubblica le immagini: solo in `.env`, mai sul Worker (docs/SEGRETI.md). */
const remoteEnvSchema = z.object({
  R2_ACCOUNT_ID: z.string().regex(/^[0-9a-f]{32}$/),
  R2_ACCESS_KEY_ID: z.string().min(1),
  R2_SECRET_ACCESS_KEY: z.string().min(1),
})

function bucketName(env: string): string {
  const bucket = readWranglerConfigs()[env]?.r2_buckets.find(({ binding }) => binding === 'MEDIA')
  if (!bucket?.bucket_name) {
    throw new Error(`Bucket MEDIA non trovato in wrangler.jsonc per l'ambiente "${env}"`)
  }
  return bucket.bucket_name
}

/** Ambiente del bucket remoto: uno di quelli pubblicati, mai il blocco locale di wrangler.jsonc. */
function remoteEnv(): string {
  const env = args.env ?? 'production'
  const environments = listEnvironments()
  if (!environments.includes(env)) {
    throw new Error(`--env ammette solo ${environments.join(' o ')}`)
  }
  return env
}

function openRemote(): MediaStore {
  if (existsSync('.env')) process.loadEnvFile('.env')
  const result = remoteEnvSchema.safeParse(process.env)
  if (!result.success) {
    const names = result.error.issues.map(({ path }) => path.join('.')).join(', ')
    throw new Error(`Variabili mancanti o non valide in .env: ${names}. Vedi docs/IMMAGINI.md`)
  }
  return openRemoteStore({
    endpoint: `https://${result.data.R2_ACCOUNT_ID}.eu.r2.cloudflarestorage.com`,
    bucket: bucketName(remoteEnv()),
    accessKeyId: result.data.R2_ACCESS_KEY_ID,
    secretAccessKey: result.data.R2_SECRET_ACCESS_KEY,
  })
}

async function confirm(count: number): Promise<boolean> {
  if (args.yes) return true
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await prompt.question(`Eliminare ${count} oggetti in modo definitivo? (si/no) `)
  prompt.close()
  return /^s[iì]$/i.test(answer.trim())
}

async function main() {
  if (args.seed && args.remote) throw new Error('--seed funziona solo sul bucket locale')
  // Da sola sembrerebbe pubblicare sull'ambiente indicato, mentre scrive nel bucket locale
  if (args.env !== undefined && !args.remote) {
    throw new Error('--env vale solo con --remote: senza, le immagini vanno nel bucket locale')
  }
  // Prima di preparare le immagini: un nome sbagliato si scopre subito
  if (args.remote) remoteEnv()
  // Con il manifest dei test, --prune cancellerebbe dal bucket le immagini vere
  if (process.env.SITE_DIR && !args.seed) {
    throw new Error('SITE_DIR serve solo ai test: toglila (unset SITE_DIR) e ripeti')
  }
  // Prima di caricare: fermarsi a metà lascerebbe il lavoro incompleto
  if (args.prune && !args.yes && !process.stdin.isTTY) {
    throw new Error('--prune chiede conferma: in uno script aggiungi --yes')
  }
  const manifestFile = join(resolveSiteDir(process.cwd()), 'media.json')
  const manifest = mediaManifestSchema.parse(JSON.parse(readFileSync(manifestFile, 'utf8')))
  const sourceDir = args.source
  if (!existsSync(sourceDir)) {
    throw new Error(`Cartella ${sourceDir}/ non trovata: creala e mettici le immagini originali`)
  }

  const store = args.remote
    ? openRemote()
    : await openLocalStore(args['persist-to'], bucketName(LOCAL_ENV))
  const common = { sourceDir, store, dryRun: args['dry-run'], log: console.log }
  try {
    if (args.seed) {
      await seedMedia({ ...common, manifest })
      return
    }
    const updated = await syncMedia({ ...common, manifest })
    if (!args['dry-run']) writeFileSync(manifestFile, `${JSON.stringify(updated, null, 2)}\n`)
    if (args.prune) await pruneMedia({ ...common, manifest: updated }, confirm)
  } finally {
    await store.close()
  }
}

try {
  await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
