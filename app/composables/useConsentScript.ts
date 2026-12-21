import { site } from '#site-public'

export type ConsentScriptStatus = 'waiting' | 'loading' | 'loaded' | 'error'

/** Script già richiesti: tornando su una pagina non vanno caricati due volte */
const loaded = new Map<string, Promise<void>>()

function loadScript(src: string, attributes: Record<string, string>): Promise<void> {
  const known = loaded.get(src)
  if (known) return known
  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.async = true
    for (const [name, value] of Object.entries(attributes)) script.setAttribute(name, value)
    script.src = src
    script.addEventListener('load', () => resolve())
    script.addEventListener('error', () => {
      // Il prossimo tentativo riparte da zero
      loaded.delete(src)
      script.remove()
      reject(new Error(`Script non caricato: ${src}`))
    })
    document.head.append(script)
  })
  loaded.set(src, promise)
  return promise
}

/**
 * Unico modo ammesso per caricare uno script di terze parti: parte solo dopo il consenso alla
 * categoria del servizio, dichiarato in site/site.ts. Guida completa: docs/COOKIE.md.
 *
 * @example
 * const { status } = useConsentScript('statistiche', 'https://stats.example/script.js')
 */
export function useConsentScript(
  serviceId: string,
  src: string,
  attributes: Record<string, string> = {},
) {
  const service = site.thirdPartyServices.find(({ id }) => id === serviceId)
  if (!service) {
    throw new Error(`Servizio "${serviceId}" non dichiarato in site/site.ts → thirdPartyServices`)
  }
  const { hasConsent } = useConsent()
  const status = ref<ConsentScriptStatus>('waiting')

  if (import.meta.client) {
    const stop = watch(
      () => hasConsent(service.category),
      async (isAllowed) => {
        if (!isAllowed || status.value === 'loading' || status.value === 'loaded') return
        status.value = 'loading'
        try {
          await loadScript(src, attributes)
          status.value = 'loaded'
        } catch {
          status.value = 'error'
        }
      },
      { immediate: true },
    )
    // Fuori da un componente (es. in un plugin) resta attivo per tutta la visita
    if (getCurrentScope()) onScopeDispose(stop)
  }

  return { status: readonly(status) }
}
