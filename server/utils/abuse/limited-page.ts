/**
 * Pagina per chi apre nel browser una pagina di un gruppo (`request.pages` in site/limits.ts) e viene
 * fermato dal limite. È testo fisso scritto qui, non la pagina di errore del sito: quella la prepara
 * Nuxt, e chi insiste oltre il limite farebbe lavorare il Worker più di una pagina `ssr: false` senza
 * limite. Così non si esegue codice del progetto e non si legge nessuna sessione.
 *
 * Niente script, stile o indirizzi, come app/error.vue: vale la CSP del sito, senza hash. Nella pagina
 * non entra nulla della richiesta.
 */
import type { ApiErrorCode } from '../../../shared/api-errors'
import type { LocaleCode, Localized } from '../../../shared/site/locales'

/** I rifiuti che una lettura può ricevere prima di arrivare a Nuxt */
export type PageStop = Exclude<ApiErrorCode, 'invalid'>

const TEXTS: Localized<Record<PageStop, { title: string; text: string }>> = {
  it: {
    rate_limited: {
      title: 'Troppe richieste',
      text: 'Hai aperto troppe pagine in poco tempo. Aspetta un momento, poi ricarica la pagina.',
    },
    unavailable: {
      title: 'Servizio non disponibile',
      text: 'In questo momento non riusciamo a mostrare la pagina. Riprova tra poco.',
    },
  },
  en: {
    rate_limited: {
      title: 'Too many requests',
      text: 'You have opened too many pages in a short time. Wait a moment, then reload the page.',
    },
    unavailable: {
      title: 'Service unavailable',
      text: 'We cannot show this page right now. Please try again shortly.',
    },
  },
}

export function renderLimitedPage(error: PageStop, locale: LocaleCode): string {
  const { title, text } = TEXTS[locale][error]
  return `<!doctype html>
<html lang="${locale}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex">
    <title>${title}</title>
  </head>
  <body>
    <main>
      <h1>${title}</h1>
      <p>${text}</p>
    </main>
  </body>
</html>
`
}
