import { site } from '#build/site-public'

/** Percorso di una pagina legale nella lingua corrente, letto da `site/site.ts`. */
export function useLegalLink(page: string) {
  const { locale } = useI18n()
  return computed(() => {
    const paths = site.legalPages[page]
    if (!paths) throw new Error(`Pagina legale non dichiarata in site/site.ts: ${page}`)
    return paths[locale.value]
  })
}
