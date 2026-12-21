/**
 * Provider di @nuxt/image per le immagini preparate da `yarn media:sync`: a partire dal nome trova
 * nel manifest la variante già pronta. Nessuna trasformazione a runtime, nessun costo.
 */
import { defineProvider } from '@nuxt/image/runtime'
import { media, mediaBase } from '#site-public'
import { MEDIA_FORMATS, mediaKey, type MediaFormat } from '../../shared/site/media-schema'

const isMediaFormat = (value: unknown): value is MediaFormat =>
  MEDIA_FORMATS.some((format) => format === value)

export default defineProvider({
  getImage: (source, { modifiers }) => {
    // @nuxt/image antepone "/" a ogni nome che non è un URL
    const name = source.replace(/^\//, '')
    const image = media[name]
    if (!image) throw new Error(`Immagine "${name}" non trovata in site/media.json`)
    // La più piccola che basta; se nessuna basta, la più grande
    const wanted = Number(modifiers?.width) || Infinity
    const width =
      image.widths.find((available) => available >= wanted) ?? image.widths.at(-1) ?? image.width
    const format = isMediaFormat(modifiers?.format) ? modifiers.format : 'webp'
    return { url: `${mediaBase}/${mediaKey(name, image.hash, width, format)}` }
  },
})
