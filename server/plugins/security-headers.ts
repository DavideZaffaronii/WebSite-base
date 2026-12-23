/**
 * Intestazioni di sicurezza delle risposte renderizzate dal Worker. I file statici le ricevono dal
 * file `_headers`, scritto al build da modules/worker/ a partire dagli stessi dati
 * (site/security.ts). Un test e2e confronta le due strade.
 */
import { getResponseHeader, setResponseHeader, setResponseHeaders, type H3Event } from 'h3'
import { defineNitroPlugin } from 'nitropack/runtime'
import { prerenderedScriptHashes } from '../../shared/security/prerendered-hashes'
import { hashPageScripts, type PageHtml } from '../utils/http/page-scripts'
import { CSP_HEADER, buildSecurityHeaders } from '../utils/http/security-headers'

interface RenderedPage {
  html: PageHtml
  /** Il contenuto scritto dai componenti, prima che un plugin aggiunga qualcosa */
  renderedBody: string[]
  /** La CSP già messa da qui */
  csp?: string
}

export default defineNitroPlugin((nitroApp) => {
  // In `yarn dev` Vite usa script e stili inline, che la CSP bloccherebbe: si prova in preview
  if (import.meta.dev) return

  nitroApp.hooks.hook('request', (event) => {
    setResponseHeaders(event, buildSecurityHeaders())
    if (event.path.startsWith('/api/')) setResponseHeader(event, 'Cache-Control', 'no-store')
  })

  const pages = new WeakMap<H3Event, RenderedPage>()

  // Prima di ogni ascoltatore di `render:html`, qualunque sia l'ordine dei plugin
  nitroApp.hooks.beforeEach(({ name, args }) => {
    if (name !== 'render:html') return
    // Si contano dal fondo: hookable 5, usato da Nitro 2, mette prima anche il nome dell'hook
    const [html, { event }] = args.slice(-2) as [PageHtml, { event: H3Event }]
    pages.set(event, { html, renderedBody: [...html.body] })
  })

  async function setPageCsp(event: H3Event) {
    const page = pages.get(event)
    if (!page) return
    // Un altro plugin ha scelto una CSP sua: resta quella
    if (page.csp !== undefined && getResponseHeader(event, CSP_HEADER) !== page.csp) return
    const hashes = await hashPageScripts(page.html, page.renderedBody)
    page.csp = buildSecurityHeaders(hashes)[CSP_HEADER] ?? ''
    setResponseHeader(event, CSP_HEADER, page.csp)
    if (import.meta.prerender) {
      // Letto da modules/worker/ per scrivere `_headers`: il prerender gira nello stesso processo
      for (const hash of hashes) prerenderedScriptHashes().add(hash)
    }
  }

  nitroApp.hooks.hook('render:html', (_html, { event }) => setPageCsp(event))
  // Di nuovo quando la pagina è completa: un plugin registrato dopo può aver aggiunto altri script
  nitroApp.hooks.hook('render:document', (_document, { event }) => setPageCsp(event as H3Event))
})
