import { z } from 'zod'

/** Larghezze generate per ogni immagine, se la sorgente è abbastanza grande. */
export const MEDIA_WIDTHS = [320, 640, 960, 1280, 1920] as const
export const MEDIA_FORMATS = ['avif', 'webp'] as const
export type MediaFormat = (typeof MEDIA_FORMATS)[number]

/** Route del Worker che serve le immagini dal bucket locale (mai in produzione). */
export const LOCAL_MEDIA_BASE = '/_media'

export const mediaImageSchema = z.strictObject({
  hash: z.string().regex(/^[0-9a-f]{16}$/),
  width: z.int().min(1),
  height: z.int().min(1),
  widths: z.array(z.int().min(1)).min(1),
  color: z.string().regex(/^#[0-9a-f]{6}$/),
  /** Immagine puramente decorativa: alt vuoto voluto */
  decorative: z.boolean(),
  alt: z.strictObject({ it: z.string(), en: z.string() }),
})

export const mediaManifestSchema = z.record(
  z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'nome: solo minuscole, numeri e trattini'),
  mediaImageSchema,
)

export type MediaImage = z.output<typeof mediaImageSchema>
export type MediaManifest = z.output<typeof mediaManifestSchema>

/** Chiave dell'oggetto su R2. L'hash rende ogni versione immutabile. */
export function mediaKey(name: string, hash: string, width: number, format: MediaFormat): string {
  return `img/${name}.${hash}/${width}.${format}`
}

/** Forma di una chiave valida: nessun altro oggetto può essere richiesto o cancellato. */
export const MEDIA_KEY = /^img\/[a-z0-9]+(?:-[a-z0-9]+)*\.[0-9a-f]{16}\/\d+\.(avif|webp)$/

/** Tutte le chiavi delle varianti di un'immagine. */
export function mediaKeys(name: string, { hash, widths }: Pick<MediaImage, 'hash' | 'widths'>) {
  return MEDIA_FORMATS.flatMap((format) =>
    widths.map((width) => ({ key: mediaKey(name, hash, width, format), width, format })),
  )
}

/** Immagini senza testo alternativo in una delle lingue. */
export function missingAlt(manifest: MediaManifest): string[] {
  return Object.entries(manifest)
    .filter(([, image]) => !image.decorative && (!image.alt.it.trim() || !image.alt.en.trim()))
    .map(([name]) => name)
}
