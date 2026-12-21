import { imageTransformations, media, mediaBase } from '#site-public'
import { MEDIA_FORMATS, mediaKey, type MediaFormat } from '#shared/site/media-schema'

/** Dati di un'immagine del manifest `site/media.json`, con l'alt nella lingua corrente. */
export function useMedia(name: string) {
  const image = media[name]
  if (!image) {
    throw new Error(`Immagine "${name}" non trovata in site/media.json: esegui yarn media:sync`)
  }
  const { locale } = useI18n()
  const createUrl = useImage()

  const url = (width: number, format: MediaFormat = 'webp') => {
    if (!imageTransformations) return createUrl(name, { width, format })
    // Trasformazioni Cloudflare: si parte dalla variante più grande (docs/IMMAGINI.md)
    const source = mediaKey(name, image.hash, image.widths.at(-1) ?? image.width, 'webp')
    return createUrl(`${mediaBase}/${source}`, { width, format })
  }

  return {
    width: image.width,
    height: image.height,
    color: image.color,
    alt: computed(() => (image.decorative ? '' : image.alt[locale.value])),
    url,
    /** Formati dal più leggero: il browser usa il primo che conosce */
    sources: MEDIA_FORMATS.map((format) => ({
      type: `image/${format}`,
      srcset: image.widths.map((width) => `${url(width, format)} ${width}w`).join(', '),
    })),
  }
}
