import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import sharp from 'sharp'
import {
  MEDIA_FORMATS,
  MEDIA_WIDTHS,
  type MediaFormat,
  type MediaImage,
} from '../../../shared/site/media-schema.ts'

const SOURCE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff']
/** Formati riconosciuti dal contenuto del file: l'estensione da sola può mentire */
const SOURCE_FORMATS = ['jpeg', 'png', 'webp', 'heif', 'tiff']
const MAX_SOURCE_BYTES = 40 * 1024 * 1024
const MAX_SOURCE_PIXELS = 100_000_000

const QUALITY: Record<MediaFormat, number> = { avif: 55, webp: 80 }
/** Da aumentare se cambia il modo di produrre le varianti: rigenera tutte le immagini */
const PIPELINE_VERSION = 1

export interface SourceImage {
  name: string
  file: string
}

export type ImageInfo = Pick<MediaImage, 'hash' | 'width' | 'height' | 'widths' | 'color'>

/** `Foto Ufficio.JPG` in `home/` → `home-foto-ufficio` */
export function toMediaName(relativePath: string): string {
  return relativePath
    .slice(0, -extname(relativePath).length)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

export function findSources(dir: string): SourceImage[] {
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => SOURCE_EXTENSIONS.includes(extname(file).toLowerCase()))
    .sort()
  const sources = files.map((file) => ({ name: toMediaName(file), file: join(dir, file) }))
  for (const { name, file } of sources) {
    if (!name) throw new Error(`${file}: il nome deve contenere lettere o numeri`)
    const twin = sources.find((other) => other.name === name && other.file !== file)
    if (twin) throw new Error(`${file} e ${twin.file} avrebbero lo stesso nome: "${name}"`)
  }
  return sources
}

/**
 * Hash calcolato dal file sorgente e dai parametri, non dai byte prodotti: sharp può generarne di
 * leggermente diversi su macOS e Linux e il manifest non coinciderebbe.
 */
function hashSource(source: Buffer): string {
  const parameters = { PIPELINE_VERSION, MEDIA_WIDTHS, MEDIA_FORMATS, QUALITY }
  return createHash('sha256')
    .update(JSON.stringify(parameters))
    .update(source)
    .digest('hex')
    .slice(0, 16)
}

/** Larghezze da generare: mai oltre l'originale, che resta la più grande se è sotto i 1920 px. */
function selectWidths(sourceWidth: number): number[] {
  const smaller = MEDIA_WIDTHS.filter((width) => width < sourceWidth)
  const largest = Math.min(sourceWidth, Math.max(...MEDIA_WIDTHS))
  return [...smaller.filter((width) => width < largest), largest]
}

const toHex = ({ r, g, b }: { r: number; g: number; b: number }) =>
  `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`

/** Controlla il file sorgente e ne ricava i dati per il manifest. */
export async function inspectSource(file: string): Promise<{ source: Buffer; info: ImageInfo }> {
  const { size } = statSync(file)
  if (size > MAX_SOURCE_BYTES) {
    throw new Error(`${file}: ${Math.round(size / 1024 / 1024)} MB, il massimo è 40 MB`)
  }
  const source = readFileSync(file)
  const metadata = await sharp(source, { limitInputPixels: MAX_SOURCE_PIXELS })
    .metadata()
    .catch(() => {
      throw new Error(`${file}: non è un'immagine leggibile o supera i 100 megapixel`)
    })
  if (!SOURCE_FORMATS.includes(metadata.format)) {
    throw new Error(`${file}: formato ${metadata.format} non supportato`)
  }
  // Dimensioni dopo la rotazione indicata nei metadati (foto scattate in verticale)
  const { width, height } = metadata.autoOrient
  const { dominant } = await sharp(source).stats()
  return {
    source,
    info: {
      hash: hashSource(source),
      width,
      height,
      widths: selectWidths(width),
      color: toHex(dominant),
    },
  }
}

/**
 * Crea una variante. sharp non copia i metadati se non glielo si chiede: posizione GPS, data e
 * modello del telefono restano fuori. `autoOrient` applica prima la rotazione, che altrimenti
 * andrebbe persa con i metadati.
 */
export function encodeVariant(source: Buffer, width: number, format: MediaFormat): Promise<Buffer> {
  return sharp(source)
    .autoOrient()
    .resize({ width, withoutEnlargement: true })
    .toFormat(format, { quality: QUALITY[format] })
    .toBuffer()
}

/** Riquadro del colore dominante, per i test quando l'immagine sorgente non è disponibile. */
export function createPlaceholder({ width, height, color }: ImageInfo): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer()
}
