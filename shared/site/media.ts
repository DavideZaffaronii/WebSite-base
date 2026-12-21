/** Costanti e funzioni sulle immagini usate anche nel browser: qui niente Zod. */
import type { Localized } from './locales.ts'

/** Larghezze generate per ogni immagine, se la sorgente è abbastanza grande. */
export const MEDIA_WIDTHS = [320, 640, 960, 1280, 1920] as const
export const MEDIA_FORMATS = ['avif', 'webp'] as const
export type MediaFormat = (typeof MEDIA_FORMATS)[number]

/** Route del Worker che serve le immagini dal bucket locale (mai in produzione). */
export const LOCAL_MEDIA_BASE = '/_media'

export interface MediaImage {
  hash: string
  width: number
  height: number
  widths: number[]
  color: string
  /** Immagine puramente decorativa: alt vuoto voluto */
  decorative: boolean
  alt: Localized
}
export type MediaManifest = Record<string, MediaImage>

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
