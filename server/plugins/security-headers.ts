/**
 * Intestazioni di sicurezza delle risposte renderizzate dal Worker. I file statici le ricevono dal
 * file `_headers`, scritto al build da modules/worker/ a partire dagli stessi dati
 * (site/security.ts). Un test e2e confronta le due strade.
 */
import { setResponseHeader, setResponseHeaders } from 'h3'
import { defineNitroPlugin } from 'nitropack/runtime'
import { hashInlineScripts } from '../../shared/security/csp'
import { prerenderedScriptHashes } from '../../shared/security/prerendered-hashes'
import { CSP_HEADER, buildSecurityHeaders } from '../utils/http/security-headers'

export default defineNitroPlugin((nitroApp) => {
  // In `yarn dev` Vite usa script e stili inline, che la CSP bloccherebbe: si prova in preview
  if (import.meta.dev) return

  nitroApp.hooks.hook('request', (event) => {
    setResponseHeaders(event, buildSecurityHeaders())
    if (event.path.startsWith('/api/')) setResponseHeader(event, 'Cache-Control', 'no-store')
  })

  nitroApp.hooks.hook('render:html', async (html, { event }) => {
    // `html.body` resta fuori: contiene i contenuti della pagina, non script da autorizzare
    const hashes = await hashInlineScripts([...html.head, ...html.bodyPrepend, ...html.bodyAppend])
    setResponseHeader(event, CSP_HEADER, buildSecurityHeaders(hashes)[CSP_HEADER] ?? '')
    if (import.meta.prerender) {
      // Letto da modules/worker/ per scrivere `_headers`: il prerender gira nello stesso processo
      for (const hash of hashes) prerenderedScriptHashes().add(hash)
    }
  })
})
