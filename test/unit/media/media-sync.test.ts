import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findSources, inspectSource, toMediaName } from '../../../scripts/lib/media/process.ts'
import {
  openLocalStore,
  openRemoteStore,
  type MediaStore,
} from '../../../scripts/lib/media/store.ts'
import { pruneMedia, seedMedia, syncMedia } from '../../../scripts/lib/media/sync.ts'
import type { MediaManifest } from '../../../shared/site/media.ts'
import { startFakeS3 } from '../../helpers/fake-s3.ts'

const FIXTURE = 'test/fixtures/media/esempio.jpg'
/** Puntatore al blocco GPS nei metadati EXIF (tag 0x8825), in entrambi gli ordini dei byte */
const hasGps = (exif?: Buffer) =>
  Boolean(exif && (exif.includes('8825', 0, 'hex') || exif.includes('2588', 0, 'hex')))

function memoryStore() {
  const objects = new Map<string, Buffer>()
  const store: MediaStore = {
    description: 'memoria',
    list: () => Promise.resolve([...objects.keys()]),
    put: (key, body) => Promise.resolve(void objects.set(key, body)),
    remove: (key) => Promise.resolve(void objects.delete(key)),
    close: () => Promise.resolve(),
  }
  return { store, objects }
}

let sourceDir: string
const log = vi.fn()
const logged = () => log.mock.calls.flat().join('\n')

beforeEach(() => {
  sourceDir = mkdtempSync(join(tmpdir(), 'media-test-'))
  log.mockClear()
})
afterEach(() => rmSync(sourceDir, { recursive: true, force: true }))

async function sync(store: MediaStore, manifest: MediaManifest = {}, dryRun = false) {
  return syncMedia({ sourceDir, store, manifest, dryRun, log })
}

/** Immagine a tinta unita, più veloce da elaborare della fixture. */
const createSource = (file: string, width: number, height: number, background = '#336699') =>
  sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toFile(join(sourceDir, file))

describe('privacy', () => {
  it('rimuove la posizione GPS e ogni altro metadato da tutte le varianti', async () => {
    const original = await sharp(FIXTURE).metadata()
    expect(hasGps(original.exif), 'la fixture deve contenere una posizione').toBe(true)

    copyFileSync(FIXTURE, join(sourceDir, 'esempio.jpg'))
    const { store, objects } = memoryStore()
    await sync(store)

    expect(objects.size).toBe(10)
    for (const [key, body] of objects) {
      const { exif, xmp, iptc } = await sharp(body).metadata()
      expect({ exif, xmp, iptc }, key).toEqual({ exif: undefined, xmp: undefined, iptc: undefined })
      expect(body.includes('Fotocamera finta'), key).toBe(false)
    }
  })

  it('raddrizza le foto verticali prima di togliere i metadati', async () => {
    const landscape = await sharp({
      create: { width: 400, height: 200, channels: 3, background: 'red' },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()
    writeFileSync(join(sourceDir, 'verticale.jpg'), landscape)
    const { store, objects } = memoryStore()
    const manifest = await sync(store)
    expect(manifest.verticale).toMatchObject({ width: 200, height: 400, widths: [200] })
    const [body] = objects.values()
    expect(await sharp(body).metadata()).toMatchObject({ width: 200, height: 400 })
  })
})

describe('manifest', () => {
  it('coincide con quello committato, quindi con quello generato in CI', async () => {
    const { info } = await inspectSource(FIXTURE)
    const committed = JSON.parse(
      readFileSync('test/fixtures/site-example/media.json', 'utf8'),
    ) as MediaManifest
    expect(committed.esempio).toMatchObject({ ...info })
  })

  it('non genera varianti più grandi dell’originale', async () => {
    await createSource('piccola.png', 200, 100)
    await createSource('media.png', 1000, 500)
    await createSource('grande.png', 2400, 100)
    const manifest = await sync(memoryStore().store)
    expect(manifest.piccola?.widths).toEqual([200])
    expect(manifest.media?.widths).toEqual([320, 640, 960, 1000])
    expect(manifest.grande?.widths).toEqual([320, 640, 960, 1280, 1920])
  })

  it('conserva i testi alternativi e segnala quelli mancanti', async () => {
    await createSource('foto.png', 100, 100)
    const { store } = memoryStore()
    const first = await sync(store)
    expect(logged()).toContain('foto')
    const alt = { it: 'Una foto', en: 'A photo' }
    first.foto!.alt = alt

    await createSource('foto.png', 100, 100, '#ff0000')
    const second = await sync(store, first)
    expect(second.foto?.alt).toEqual(alt)
    expect(second.foto?.hash).not.toBe(first.foto?.hash)
  })

  it('tiene le immagini la cui sorgente non è su questo computer', async () => {
    await createSource('foto.png', 100, 100)
    const { store } = memoryStore()
    const manifest = await sync(store)
    rmSync(join(sourceDir, 'foto.png'))
    expect(await sync(store, manifest)).toEqual(manifest)
  })

  it('una seconda esecuzione non ricarica nulla', async () => {
    await createSource('foto.png', 100, 100)
    const { store } = memoryStore()
    const put = vi.spyOn(store, 'put')
    const manifest = await sync(store)
    expect(put).toHaveBeenCalledTimes(2)
    await sync(store, manifest)
    expect(put).toHaveBeenCalledTimes(2)
  })
})

describe('file sorgente', () => {
  it('ricava un nome valido e rifiuta i doppioni', async () => {
    expect(toMediaName('Foto Città (1).JPG')).toBe('foto-citta-1')
    expect(toMediaName('home/hero.png')).toBe('home-hero')
    await createSource('foto uno.png', 10, 10)
    await createSource('foto-uno.png', 10, 10)
    expect(() => findSources(sourceDir)).toThrow(/stesso nome/)
  })

  it('rifiuta un file che non è un’immagine, qualunque sia l’estensione', async () => {
    writeFileSync(join(sourceDir, 'finta.jpg'), '<script>alert(1)</script>')
    await expect(sync(memoryStore().store)).rejects.toThrow(/finta\.jpg/)
    writeFileSync(
      join(sourceDir, 'finta.jpg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>',
    )
    await expect(sync(memoryStore().store)).rejects.toThrow(/formato svg non supportato/)
  })
})

describe('--dry-run, --prune e --seed', () => {
  it('--dry-run non scrive e non elimina nulla', async () => {
    await createSource('foto.png', 100, 100)
    const { store, objects } = memoryStore()
    await sync(store, {}, true)
    expect(objects.size).toBe(0)
    expect(logged()).toContain('da caricare')

    const orphan = `img/vecchia.${'a'.repeat(16)}/320.webp`
    objects.set(orphan, Buffer.from('x'))
    const confirm = vi.fn()
    await pruneMedia({ store, manifest: {}, dryRun: true, log }, confirm)
    expect(confirm).not.toHaveBeenCalled()
    expect(objects.has(orphan)).toBe(true)
  })

  it('--prune elimina solo le immagini tolte dal manifest e solo dopo la conferma', async () => {
    await createSource('foto.png', 100, 100)
    const { store, objects } = memoryStore()
    const manifest = await sync(store)
    const current = [...objects.keys()]
    const orphan = `img/vecchia.${'a'.repeat(16)}/320.webp`
    objects.set(orphan, Buffer.from('x'))
    objects.set('img/altro-file.pdf', Buffer.from('x'))
    const options = { store, manifest, dryRun: false, log }

    expect(await pruneMedia(options, () => Promise.resolve(false))).toBe(0)
    expect(objects.has(orphan)).toBe(true)
    expect(await pruneMedia(options, () => Promise.resolve(true))).toBe(1)
    expect([...objects.keys()].sort()).toEqual([...current, 'img/altro-file.pdf'].sort())
  })

  it('--seed usa un segnaposto se la sorgente manca, ma si ferma se il manifest è vecchio', async () => {
    await createSource('foto.png', 100, 50)
    const manifest = await sync(memoryStore().store)
    const seed = (store: MediaStore) =>
      seedMedia({ sourceDir, store, manifest, dryRun: false, log })

    rmSync(join(sourceDir, 'foto.png'))
    const { store, objects } = memoryStore()
    await seed(store)
    expect(await sharp([...objects.values()][0]).metadata()).toMatchObject({
      width: 100,
      height: 50,
    })

    await createSource('foto.png', 100, 50, '#00ff00')
    await expect(seed(memoryStore().store)).rejects.toThrow(/non è aggiornato/)
  })
})

describe('archivi', () => {
  it('bucket locale: carica, elenca ed elimina', async () => {
    const store = await openLocalStore(join(sourceDir, 'stato'), 'prova')
    try {
      await store.put('img/a.webp', Buffer.from('a'), 'image/webp')
      expect(await store.list()).toEqual(['img/a.webp'])
      await store.remove('img/a.webp')
      expect(await store.list()).toEqual([])
    } finally {
      await store.close()
    }
  })

  describe('bucket remoto, su un finto endpoint S3', () => {
    const credentials = { bucket: 'media', accessKeyId: 'chiave', secretAccessKey: 'valore-finto' }

    it('carica, elenca più pagine ed elimina', async () => {
      const s3 = await startFakeS3()
      try {
        await createSource('foto.png', 700, 100)
        const store = openRemoteStore({ ...credentials, endpoint: s3.endpoint })
        const manifest = await sync(store)
        // Sei oggetti con tre per pagina
        expect(await store.list()).toEqual([...s3.objects.keys()].sort())
        expect(s3.objects.size).toBe(6)
        const [key, object] = [...s3.objects].find(([name]) => name.endsWith('.avif'))!
        expect(object.contentType).toBe('image/avif')
        expect(object.cacheControl).toBe('public, max-age=31536000, immutable')
        expect((await sharp(object.body).metadata()).width).toBe(
          Number(/(\d+)\.avif$/.exec(key)?.[1]),
        )

        await pruneMedia({ store, manifest: {}, dryRun: false, log }, () => Promise.resolve(true))
        expect(s3.objects.size).toBe(0)
        expect(manifest.foto?.widths).toEqual([320, 640, 700])
      } finally {
        await s3.close()
      }
    })

    it('spiega un accesso negato senza mostrare le credenziali', async () => {
      const s3 = await startFakeS3({ accessKeyId: 'altra' })
      try {
        const store = openRemoteStore({ ...credentials, endpoint: s3.endpoint })
        const error = await store.list().catch((cause: Error) => cause)
        expect(String(error)).toContain('AccessDenied')
        expect(String(error)).not.toMatch(/chiave|valore-finto/)
      } finally {
        await s3.close()
      }
    })

    it('firma le richieste con la chiave segreta', async () => {
      const s3 = await startFakeS3({ secretAccessKey: 'un-altro-valore' })
      try {
        const store = openRemoteStore({ ...credentials, endpoint: s3.endpoint })
        await expect(store.put('img/a.webp', Buffer.from('a'), 'image/webp')).rejects.toThrow(
          'SignatureDoesNotMatch',
        )
        expect(s3.objects.size).toBe(0)
      } finally {
        await s3.close()
      }
    })
  })
})

it('non tocca un bucket con il manifest dei test rimasto in SITE_DIR', () => {
  const env = { ...process.env, SITE_DIR: 'test/fixtures/site-example' }
  const { status, stderr } = spawnSync(
    process.execPath,
    ['scripts/media-sync.ts', '--remote', '--prune', '--yes'],
    { env, encoding: 'utf8' },
  )
  expect(status).toBe(1)
  expect(stderr).toContain('SITE_DIR')
})

describe('--env', () => {
  // Senza SITE_DIR dei test, e senza credenziali vere: nessuna di queste prove deve arrivare a un bucket
  const { SITE_DIR: _, ...shell } = process.env
  const env = { ...shell, R2_ACCOUNT_ID: '', R2_ACCESS_KEY_ID: '', R2_SECRET_ACCESS_KEY: '' }
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/media-sync.ts', '--dry-run', ...args], {
      env,
      encoding: 'utf8',
    })

  it('senza --remote si ferma: le immagini andrebbero nel bucket locale, non in quello indicato', () => {
    for (const name of ['preview', 'production']) {
      const { status, stderr } = run('--env', name)
      expect(status, name).toBe(1)
      expect(stderr, name).toContain('--env vale solo con --remote')
    }
  })

  it('ammette solo gli ambienti pubblicati, non il blocco locale né un nome inventato', () => {
    for (const name of ['', 'prova', 'Production']) {
      const { status, stderr } = run('--remote', '--env', name)
      expect(status, name).toBe(1)
      expect(stderr, name).toContain('--env ammette solo production o preview')
    }
  })
})
