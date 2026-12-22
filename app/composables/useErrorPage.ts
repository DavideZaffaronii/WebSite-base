import type { NuxtError } from '#app'
import { localeInPath } from '#shared/site/not-found'

/**
 * Testi della pagina di errore, con titolo, lingua e `noindex` già impostati. La grafica è libera, ma
 * i testi vanno presi da qui: la stessa pagina 404 è un file statico mostrato a molti indirizzi.
 *
 * `versions` ha una voce, nella lingua dell'indirizzo. Senza lingua nell'indirizzo (`/qualcosa`) ne ha
 * una per lingua, da mostrare tutte: scegliere in base al browser cambierebbe il testo sotto gli occhi
 * di chi legge e darebbe un errore di idratazione in console.
 */
export async function useErrorPage(error: MaybeRefOrGetter<NuxtError>) {
  const site = useSite()
  const localePath = useLocalePath()
  const { t, locales, loadLocaleMessages } = useI18n()
  const locale = localeInPath(useRoute().path, site.locales)
  const codes = locale ? [locale] : site.locales

  const versions = computed(() => {
    const kind = toValue(error).statusCode === 404 ? 'notFound' : 'generic'
    return codes.map((code) => ({
      code,
      lang: locales.value.find((item) => item.code === code)?.language ?? code,
      title: t(`error.${kind}Title`, {}, { locale: code }),
      text: t(`error.${kind}Text`, {}, { locale: code }),
      homePath: localePath('/', code),
      homeLabel: t('error.backHome', {}, { locale: code }),
    }))
  })

  useHead(() => ({
    title: versions.value.map(({ title }) => title).join(' · '),
    htmlAttrs: {
      lang: (versions.value.find(({ code }) => code === site.defaultLocale) ?? versions.value[0]!)
        .lang,
      dir: 'ltr',
    },
    meta: [{ name: 'robots', content: 'noindex' }],
  }))

  // Nel browser è caricata solo la lingua corrente. Se una traduzione non arriva (rete assente) la
  // pagina di errore deve comparire lo stesso
  await Promise.allSettled(codes.map((code) => loadLocaleMessages(code)))
  return { versions }
}
