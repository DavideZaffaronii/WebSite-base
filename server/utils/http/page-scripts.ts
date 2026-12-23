import { hashInlineScripts } from '../../../shared/security/csp'

/** Le parti di una pagina, come le passa Nuxt all'hook `render:html` */
export interface PageHtml {
  head: string[]
  bodyPrepend: string[]
  body: string[]
  bodyAppend: string[]
}

/**
 * Commento che Vue mette attorno a un `<Teleport to="body">`. Il suo contenuto finisce in `bodyPrepend`
 * insieme ai tag di Nuxt, ma è contenuto della pagina come il resto.
 */
const TELEPORT_MARKER = '<!--teleport'

/**
 * Le parti scritte da Nuxt e dai suoi moduli, le sole di cui si autorizzano gli script inline. Ciò che
 * hanno prodotto i componenti (`renderedBody`, com'era prima di ogni plugin) resta fuori: può contenere
 * testi scritti da altri, e un loro `<script>` verrebbe autorizzato insieme agli altri.
 */
export function frameworkHtml(html: PageHtml, renderedBody: readonly string[]): string[] {
  // I moduli aggiungono pezzi in coda (es. nuxt-site-config sulle pagine senza SSR). Se invece uno ha
  // riscritto il contenuto, non si distingue più chi ha scritto cosa: non si autorizza nulla
  const isIntact = renderedBody.every((chunk) => html.body.includes(chunk))
  return [
    ...html.head,
    ...html.bodyPrepend.filter((chunk) => !chunk.includes(TELEPORT_MARKER)),
    ...(isIntact ? html.body.filter((chunk) => !renderedBody.includes(chunk)) : []),
    ...html.bodyAppend,
  ]
}

export const hashPageScripts = (html: PageHtml, renderedBody: readonly string[]) =>
  hashInlineScripts(frameworkHtml(html, renderedBody))
