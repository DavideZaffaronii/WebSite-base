import {
  MEDIA_KEY,
  mediaKeys,
  missingAlt,
  type MediaManifest,
} from '../../../shared/site/media-schema.ts'
import { createPlaceholder, encodeVariant, findSources, inspectSource } from './process.ts'
import type { MediaStore } from './store.ts'

export interface SyncOptions {
  sourceDir: string
  manifest: MediaManifest
  store: MediaStore
  dryRun: boolean
  log: (message: string) => void
}

/** Carica solo le varianti che mancano nel bucket. */
async function uploadMissing(
  { store, dryRun, log }: SyncOptions,
  name: string,
  image: MediaManifest[string],
  existing: Set<string>,
  source: Buffer,
): Promise<number> {
  const missing = mediaKeys(name, image).filter(({ key }) => !existing.has(key))
  for (const { key, width, format } of missing) {
    log(`${dryRun ? 'da caricare' : 'carico'}: ${key}`)
    if (dryRun) continue
    await store.put(key, await encodeVariant(source, width, format), `image/${format}`)
  }
  return missing.length
}

/**
 * Prepara e carica le immagini di `sourceDir` e restituisce il manifest aggiornato. Le immagini del
 * manifest senza file sorgente restano: `media/` non è nel repository, quindi su un altro computer
 * può mancare. I testi alternativi già scritti non si toccano mai.
 */
export async function syncMedia(options: SyncOptions): Promise<MediaManifest> {
  const { sourceDir, store, log } = options
  const manifest = { ...options.manifest }
  const sources = findSources(sourceDir)
  if (sources.length === 0) log(`Nessuna immagine in ${sourceDir}`)

  const existing = new Set(await store.list())
  let uploaded = 0
  for (const { name, file } of sources) {
    const { source, info } = await inspectSource(file)
    const previous = manifest[name]
    const image = {
      ...info,
      decorative: previous?.decorative ?? false,
      alt: previous?.alt ?? { it: '', en: '' },
    }
    uploaded += await uploadMissing(options, name, image, existing, source)
    manifest[name] = image
  }

  log(
    `${sources.length} immagini, ${uploaded} varianti ${options.dryRun ? 'da caricare' : 'caricate'} → ${store.description}`,
  )
  const names = missingAlt(manifest)
  if (names.length > 0) {
    log(`Da completare in site/media.json, alt IT e EN (o "decorative": true): ${names.join(', ')}`)
  }
  return Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b, 'en')))
}

/**
 * Riempie il bucket locale per i test, senza toccare il manifest. Se la sorgente manca (in CI
 * `media/` non esiste) usa un riquadro dello stesso colore e delle stesse dimensioni.
 */
export async function seedMedia(options: SyncOptions): Promise<void> {
  const { manifest, store, log } = options
  const sources = new Map(findSources(options.sourceDir).map(({ name, file }) => [name, file]))
  const existing = new Set(await store.list())
  let uploaded = 0
  for (const [name, image] of Object.entries(manifest)) {
    const file = sources.get(name)
    const inspected = file ? await inspectSource(file) : null
    const isCurrent = inspected?.info.hash === image.hash
    if (inspected && !isCurrent) {
      throw new Error(`${name}: site/media.json non è aggiornato, esegui yarn media:sync`)
    }
    const source = inspected?.source ?? (await createPlaceholder(image))
    uploaded += await uploadMissing({ ...options, log: () => {} }, name, image, existing, source)
  }
  log(`${uploaded} varianti caricate → ${store.description}`)
}

/** Oggetti del bucket che nessuna immagine del manifest usa più. */
export async function findOrphans(store: MediaStore, manifest: MediaManifest): Promise<string[]> {
  const used = new Set(
    Object.entries(manifest).flatMap(([name, image]) =>
      mediaKeys(name, image).map(({ key }) => key),
    ),
  )
  // MEDIA_KEY: non si propone mai di cancellare un oggetto che lo script non può aver creato
  return (await store.list()).filter((key) => MEDIA_KEY.test(key) && !used.has(key))
}

export async function pruneMedia(
  { store, manifest, dryRun, log }: Omit<SyncOptions, 'sourceDir'>,
  confirm: (count: number) => Promise<boolean>,
): Promise<number> {
  const orphans = await findOrphans(store, manifest)
  if (orphans.length === 0) {
    log('Nessuna immagine da eliminare')
    return 0
  }
  for (const key of orphans) log(`da eliminare: ${key}`)
  if (dryRun) return 0
  if (!(await confirm(orphans.length))) {
    log('Eliminazione annullata')
    return 0
  }
  for (const key of orphans) await store.remove(key)
  log(`${orphans.length} oggetti eliminati da ${store.description}`)
  return orphans.length
}
