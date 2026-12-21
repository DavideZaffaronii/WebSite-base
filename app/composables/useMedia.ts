import { imageTransformations, media, mediaBase } from '#site-public'
import { MEDIA_FORMATS, mediaKey, type MediaFormat } from '#shared/site/media'

/** Dati di un'immagine del manifest `site/media.json`, con l'alt nella lingua corrente. */
export const useMedia = (name: string) => useMediaLookup()(name)

/** Come `useMedia`, quando il nome dell'immagine può cambiare: la funzione si usa ovunque. */
export function useMediaLookup() {
  const { locale } = useI18n()
  const createUrl = useImage()
  return (name: string) => describeMedia(name, locale, createUrl)
}

function describeMedia(
  name: string,
  locale: ReturnType<typeof useI18n>['locale'],
  createUrl: ReturnType<typeof useImage>,
) {
  const image = media[name]
  if (!image) {
    throw new Error(`Immagine "${name}" non trovata in site/media.json: esegui yarn media:sync`)
  }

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
