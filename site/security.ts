/**
 * Unica fonte delle intestazioni di sicurezza. Da qui nascono sia il file `_headers` (file statici)
 * sia le intestazioni delle risposte del Worker.
 *
 * Non serve aggiungere a mano i domini dei servizi esterni o delle immagini: si dichiarano in
 * site/site.ts e la CSP si estende da sola. Gli hash degli script inline di Nuxt vengono calcolati
 * al build (pagine statiche) o a ogni risposta (pagine del Worker).
 *
 * Dove si esegue codice (default-src, script-src, worker-src, child-src, object-src, base-uri) sono
 * ammessi solo 'self', 'none' e origini https:// con il dominio per intero, più 'wasm-unsafe-eval' in
 * script-src. Mai 'unsafe-eval', mai 'unsafe-inline' fuori da style-src-attr, mai per gli script un
 * dominio su cui pubblica chiunque, es. cdn.jsdelivr.net (docs/COOKIE.md). Altrimenti `yarn lint` e il
 * build si fermano (modules/site/checks.ts).
 */
import { defineSecurity } from '../shared/security/csp.ts'

export const security = defineSecurity({
  csp: {
    'default-src': ["'self'"],
    'script-src': ["'self'"],
    'script-src-attr': ["'none'"],
    'style-src': ["'self'"],
    // Solo per gli attributi style="…", che Vue scrive nell'HTML per v-show e :style.
    // I tag <style> restano vietati
    'style-src-attr': ["'unsafe-inline'"],
    'img-src': ["'self'", 'data:'],
    'font-src': ["'self'"],
    'connect-src': ["'self'"],
    // Il worker di ALTCHA è un file del nostro dominio: blob: non serve
    'worker-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  },
  headers: {
    // `preload` è una scelta quasi irreversibile: si aggiunge solo per decisione del titolare
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': [
      'accelerometer=()',
      'autoplay=()',
      'camera=()',
      'display-capture=()',
      'encrypted-media=()',
      'fullscreen=(self)',
      'geolocation=()',
      'gyroscope=()',
      'magnetometer=()',
      'microphone=()',
      'midi=()',
      'payment=()',
      'publickey-credentials-get=()',
      'usb=()',
      'xr-spatial-tracking=()',
    ].join(', '),
  },
})
