import { describe, expect, it } from 'vitest'
import { BASE_WORKER_NAME } from '../../../scripts/lib/template-values.ts'
import { resolveAppEnv } from '../../../server/utils/app-env.ts'
import { describeError } from '../../../server/utils/http/describe-error.ts'
import { hashPageScripts } from '../../../server/utils/http/page-scripts.ts'
import { finalizeResponse } from '../../../server/utils/http/security-headers.ts'
import {
  hashInlineScripts,
  resolveCspDirectives,
  serializeCsp,
} from '../../../shared/security/csp.ts'
import { LOCALE_COOKIE_NAME } from '../../../shared/site/cookies.ts'
import { security } from '../../../site/security.ts'
import { site } from '../../../site/site.ts'

describe('CSP', () => {
  it('non ammette script inline o eval', () => {
    const isBase = site.workerName === BASE_WORKER_NAME
    // Le aggiunte che site/security.ts ammette in un progetto. Nella base nessuna
    const isAllowed = (source: string) =>
      !isBase && (source === "'wasm-unsafe-eval'" || source.startsWith('https://'))
    const scripts = security.csp['script-src']?.filter((source) => !isAllowed(source))
    expect(scripts).toEqual(["'self'"])
    // Senza virgolette comprende 'wasm-unsafe-eval'
    expect(serializeCsp(security.csp)).not.toContain(isBase ? 'unsafe-eval' : "'unsafe-eval'")
    // Unica eccezione documentata: gli attributi style. Un progetto può toglierla
    const inline = Object.entries(security.csp).flatMap(([name, sources]) =>
      sources.filter((source) => source === "'unsafe-inline'").map(() => name),
    )
    expect(['style-src-attr']).toEqual(isBase ? inline : expect.arrayContaining(inline))
  })

  // Un progetto può aggiungere fonti e direttive. Nella base un'aggiunta arriva a tutti i progetti: va
  // decisa, e scritta anche qui
  const BASE_CSP: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'"],
    'script-src-attr': ["'none'"],
    'style-src': ["'self'"],
    'style-src-attr': ["'unsafe-inline'"],
    'img-src': ["'self'", 'data:'],
    'font-src': ["'self'"],
    'connect-src': ["'self'"],
    'worker-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  }
  const isBase = site.workerName === BASE_WORKER_NAME

  it.runIf(isBase)('nella base è quella prevista, fonte per fonte', () => {
    expect(security.csp).toEqual(BASE_CSP)
  })

  // In un progetto i valori possono cambiare, quindi non si confrontano uno per uno. Si controlla ciò che
  // nessuna aggiunta giustifica: `yarn lint` guarda le fonti, non se una direttiva è sparita
  describe('in ogni progetto resta chiuso ciò che la base chiude', () => {
    const { csp } = security

    it('le direttive che non ereditano da default-src ci sono ancora', () => {
      // Senza, il browser non mette limiti: un form può inviare altrove, il sito può stare in un iframe
      for (const name of ['default-src', 'base-uri', 'form-action', 'frame-ancestors']) {
        expect(Object.keys(csp), name).toContain(name)
        expect(csp[name], name).not.toEqual([])
      }
    })

    it('plugin e attributi con codice restano vietati', () => {
      // Tolta, object-src eredita da default-src: va bene solo se anche quella è 'none'
      expect(csp['object-src'] ?? csp['default-src']).toEqual(["'none'"])
      // Tolta, script-src-attr eredita da script-src, dove 'unsafe-inline' non entra: è lo stesso
      expect(csp['script-src-attr'] ?? ["'none'"]).toEqual(["'none'"])
    })

    it('nessuna direttiva ha parole chiave in più di quelle della base', () => {
      // Un progetto aggiunge domini. Una parola tra apici ('unsafe-inline', 'unsafe-hashes',
      // 'strict-dynamic'…) cambia invece cosa può girare: restano 'self', 'none', quelle che la base
      // ha già in quella direttiva e 'wasm-unsafe-eval', che site/security.ts ammette in script-src
      const extra = Object.entries(csp).flatMap(([name, sources]) =>
        sources
          .filter((source) => source.startsWith("'"))
          .filter((source) => !["'self'", "'none'"].includes(source.toLowerCase()))
          .filter((source) => !BASE_CSP[name]?.includes(source))
          .filter((source) => !(name === 'script-src' && source === "'wasm-unsafe-eval'"))
          .map((source) => `${name} ${source}`),
      )
      expect(extra).toEqual([])
    })
  })

  it('si estende con i servizi attivi e il dominio delle immagini', () => {
    // Valori fissi: in site/security.ts un progetto può avere altre fonti e altre direttive
    const csp = {
      'default-src': ["'self'"],
      'script-src': ["'self'"],
      'img-src': ["'self'", 'data:'],
    }
    const directives = resolveCspDirectives(csp, {
      mediaOrigin: 'https://media.sito.example',
      services: [
        {
          id: 'mappe',
          name: 'Mappe',
          category: 'preferences',
          csp: {
            'frame-src': ['https://mappe.example'],
            'script-src': ['https://mappe.example'],
          },
        },
      ],
    })
    expect(directives['img-src']).toEqual(["'self'", 'data:', 'https://media.sito.example'])
    expect(directives['script-src']).toEqual(["'self'", 'https://mappe.example'])
    expect(directives['frame-src']).toEqual(["'self'", 'https://mappe.example'])
    expect(serializeCsp(directives)).toBe(
      "default-src 'self'; script-src 'self' https://mappe.example; " +
        "img-src 'self' data: https://media.sito.example; frame-src 'self' https://mappe.example",
    )
    expect(csp['script-src']).toEqual(["'self'"])
  })

  it('calcola gli hash dei soli script inline eseguibili', async () => {
    const hashes = await hashInlineScripts([
      '<script>alert(1)</script><script src="/a.js"></script>',
      '<script type="application/json">{"a":1}</script>',
      '<script type="importmap">{}</script>',
    ])
    expect(hashes).toHaveLength(2)
    // printf 'alert(1)' | openssl dgst -sha256 -binary | base64
    expect(hashes).toContain("'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='")
  })

  it.each([
    ['un attributo', '<meta name="description" content="<script>alert(1)</script>">'],
    ['un attributo con apici', "<meta content='a \"> <script>alert(1)</script>'>"],
    ['un commento', '<!-- <script>alert(1)</script> -->'],
    // Per il browser il contenuto di questi elementi è solo testo: es. un colore scelto da un utente
    // e scritto in uno stile con useHead()
    ['uno stile', '<style>:root{--brand:<script>alert(1)</script>}</style>'],
    ['uno stile con attributi', '<STYLE media="a>b"><script>alert(1)</script></Style >'],
    ['un <noscript>', '<noscript><script>alert(1)</script></noscript>'],
    ['un titolo', '<title><script>alert(1)</script></title>'],
    ['un’area di testo', '<textarea><script>alert(1)</script></textarea>'],
    ['un riquadro', '<iframe src="/a"><script>alert(1)</script></iframe>'],
  ])('non autorizza uno script scritto dentro %s', async (_label, html) => {
    const hashes = await hashInlineScripts([`${html}<script data-a="x > y">alert(2)</script>`])
    // Quello vero che segue, con un ">" in un attributo, è l'unico
    expect(hashes).toEqual(await hashInlineScripts(['<script>alert(2)</script>']))
    expect(hashes).toHaveLength(1)
  })

  it.each([
    ['un commento', '<!-- <script>alert(1)</script>'],
    ['uno stile', '<style>a{}<script>alert(1)</script>'],
  ])(
    'non autorizza nulla dopo %s mai chiuso: per il browser è tutto testo',
    async (_label, html) => {
      expect(await hashInlineScripts([html, '<script>alert(2)</script>'])).toEqual([])
    },
  )

  it('autorizza lo script dentro un elemento che di uno stile ha solo l’inizio del nome', async () => {
    const hashes = await hashInlineScripts(['<style-guide><script>alert(2)</script></style-guide>'])
    expect(hashes).toEqual(await hashInlineScripts(['<script>alert(2)</script>']))
    expect(hashes).toHaveLength(1)
  })
})

describe('script da autorizzare in una pagina', () => {
  const page = () => ({
    head: ['<script>head()</script>'],
    bodyPrepend: ['<script>open()</script>'],
    body: ['<div><script>injected()</script></div>', '<div id="teleports"></div>'],
    bodyAppend: ['<script>close()</script>'],
  })
  const framework = ['<script>head()</script><script>open()</script><script>close()</script>']

  it('sono quelli di Nuxt, mai quelli nel contenuto', async () => {
    const html = page()
    const teleport = '<!--teleport start anchor--><script>injected()</script><!--teleport anchor-->'
    html.bodyPrepend.push(teleport)
    expect(await hashPageScripts(html, [...page().body])).toEqual(
      await hashInlineScripts(framework),
    )
  })

  it('comprendono quelli che un modulo aggiunge dopo il contenuto', async () => {
    const html = page()
    html.body.push('<script>module()</script>')
    expect(await hashPageScripts(html, page().body)).toEqual(
      await hashInlineScripts([...framework, '<script>module()</script>']),
    )
  })

  it('se un modulo riscrive il contenuto non ne autorizza nessuno', async () => {
    const html = page()
    html.body = [`${html.body.join('')}<script>module()</script>`]
    expect(await hashPageScripts(html, page().body)).toEqual(await hashInlineScripts(framework))
  })
})

describe('intestazioni finali del Worker', () => {
  const html = (headers: Record<string, string> = {}, status = 200) =>
    new Response('x', { status, headers: { 'Content-Type': 'text/html', ...headers } })

  // I test end-to-end confrontano le risposte con site/security.ts: da soli non si accorgono di
  // un'intestazione tolta o indebolita lì. Un progetto può cambiarle, sapendo cosa toglie
  const BASE_HEADERS: Record<string, string> = {
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy':
      'accelerometer=(), autoplay=(), camera=(), display-capture=(), encrypted-media=(), ' +
      'fullscreen=(self), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), ' +
      'midi=(), payment=(), publickey-credentials-get=(), usb=(), xr-spatial-tracking=()',
  }
  const isBase = site.workerName === BASE_WORKER_NAME

  it.runIf(isBase)('nella base sono quelle previste, valore per valore', () => {
    expect(security.headers).toEqual(BASE_HEADERS)
  })

  // Un progetto può dare un permesso a sé stesso o togliere `includeSubDomains` (docs/DEPLOY.md). Qui c'è
  // ciò che nessuna di queste scelte richiede
  describe('in ogni progetto restano le protezioni della base', () => {
    const headers = Object.fromEntries(
      Object.entries(security.headers).map(([name, value]) => [name.toLowerCase(), value]),
    )

    it('nessuna intestazione della base è stata tolta', () => {
      const names = Object.keys(BASE_HEADERS).map((name) => name.toLowerCase())
      expect(Object.keys(headers)).toEqual(expect.arrayContaining(names))
      for (const name of names) expect(headers[name]?.trim(), name).not.toBe('')
    })

    it('HTTPS resta obbligatorio per almeno sei mesi', () => {
      // Sotto questa durata i controlli più diffusi la considerano assente; con 0 il browser la dimentica
      const [, seconds] = /^max-age=(\d+)(?:;|$)/.exec(headers['strict-transport-security']!) ?? []
      expect(Number(seconds)).toBeGreaterThanOrEqual(15_768_000)
    })

    it('il browser non indovina il tipo dei file', () => {
      expect(headers['x-content-type-options']).toBe('nosniff')
    })

    it('un altro sito non riceve mai l’indirizzo completo della pagina, né un riferimento alla finestra', () => {
      // Le due politiche che mandano percorso e parametri anche fuori dal sito
      expect(headers['referrer-policy']).not.toMatch(/unsafe-url|no-referrer-when-downgrade/i)
      expect(headers['cross-origin-opener-policy']).toMatch(/^same-origin(?:-allow-popups)?$/)
    })

    it('nessuna funzione del browser è aperta a tutti', () => {
      // `camera=(self)` è una scelta del progetto; `camera=*` la dà anche a ogni iframe
      expect(headers['permissions-policy']).not.toMatch(/=\s*\(?\s*\*/)
    })
  })

  it('le mette su ogni risposta e sostituisce quelle di Nitro negli errori JSON', () => {
    const response = finalizeResponse(
      '/api/x',
      Response.json({}, { status: 500, headers: { 'Referrer-Policy': 'no-referrer' } }),
      'production',
    )
    for (const [name, value] of Object.entries(security.headers)) {
      expect(response.headers.get(name)).toBe(value)
    }
    expect(response.headers.get('Content-Security-Policy')).toBe(serializeCsp(security.csp))
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })

  it('conserva la CSP con gli hash delle pagine HTML', () => {
    const csp = "script-src 'self' 'sha256-abc'"
    const response = finalizeResponse('/it', html({ 'Content-Security-Policy': csp }), 'production')
    expect(response.headers.get('Content-Security-Policy')).toBe(csp)
    expect(
      finalizeResponse('/it', html(), 'production').headers.get('Content-Security-Policy'),
    ).toBe(serializeCsp(security.csp))
  })

  it('la pagina di errore del sito conserva gli hash dei suoi script', () => {
    const csp = "script-src 'self' 'sha256-abc'"
    const page = finalizeResponse(
      '/it/x',
      html({ 'Content-Security-Policy': csp }, 404),
      'production',
    )
    expect(page.headers.get('Content-Security-Policy')).toBe(csp)
  })

  it('una route può avere valori propri: CSP di un file, Referrer-Policy di una pagina', () => {
    const own = {
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'altro',
    }
    const file = new Response('x', { headers: { 'Content-Type': 'image/webp', ...own } })
    const { headers } = finalizeResponse('/api/avatar', file, 'production')
    expect(headers.get('Content-Security-Policy')).toBe(own['Content-Security-Policy'])
    expect(headers.get('Referrer-Policy')).toBe('no-referrer')
    // Le altre restano quelle del sito
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff')

    const page = finalizeResponse('/it/conferma', html(own), 'production')
    expect(page.headers.get('Referrer-Policy')).toBe('no-referrer')
    const error = finalizeResponse('/it/conferma', html(own, 500), 'production')
    expect(error.headers.get('Referrer-Policy')).toBe(security.headers['Referrer-Policy'])
    // Pagina di errore generica di Nitro: ha una CSP propria, più debole
    const generic = html({ 'Content-Security-Policy': "script-src 'none'" }, 500)
    expect(
      finalizeResponse('/it', generic, 'production').headers.get('Content-Security-Policy'),
    ).toBe(serializeCsp(security.csp))
  })

  it('non dice con quale software è fatto il sito', () => {
    // Nuxt la scrive su ogni pagina che renderizza, anche su quelle di errore
    for (const status of [200, 404, 500]) {
      const page = finalizeResponse('/it', html({ 'X-Powered-By': 'Nuxt' }, status), 'production')
      expect(page.headers.has('X-Powered-By'), String(status)).toBe(false)
    }
  })

  it('non lascia in cache un file mancante', () => {
    const cached = { 'Cache-Control': 'public, max-age=31536000, immutable' }
    // Come le scrive normalizePathname: la cartella `/_nuxt/` arriva senza barra finale
    for (const path of ['/_nuxt/a.js', '/_nuxt', '/it/pagina']) {
      const missing = finalizeResponse(path, html(cached, 404), 'production')
      expect(missing.headers.get('Cache-Control'), path).toBe('no-store')
    }
    const found = finalizeResponse('/_nuxt/a.js', html(cached), 'production')
    expect(found.headers.get('Cache-Control')).toBe(cached['Cache-Control'])
  })

  it('un errore non ricorda la lingua e resta fuori dai motori di ricerca', () => {
    // Come arrivano da Nuxt: la pagina richiesta e quella di errore scrivono il cookie una volta a testa,
    // e @nuxtjs/robots mette l'indicazione del percorso prima di sapere se la pagina esiste
    const fromNuxt = (status: number, location?: string) => {
      const headers = new Headers({ 'Content-Type': 'text/html', 'X-Robots-Tag': 'index, follow' })
      if (location) headers.set('Location', location)
      headers.append('Set-Cookie', `${LOCALE_COOKIE_NAME}=it; Path=/; SameSite=Lax`)
      headers.append('Set-Cookie', 'sessione=; Max-Age=0; Path=/; HttpOnly')
      headers.append('Set-Cookie', `${LOCALE_COOKIE_NAME}=it; Path=/; SameSite=Lax`)
      return new Response(null, { status, headers })
    }
    for (const status of [400, 401, 403, 404, 410, 429, 500, 503]) {
      for (const path of ['/it/x', '/api/x', '/_media/x']) {
        const { headers } = finalizeResponse(path, fromNuxt(status), 'production')
        // Un cookie del progetto resta: un 401 può dover chiudere una sessione scaduta
        expect(headers.getSetCookie(), `${path} ${status}`).toEqual([
          'sessione=; Max-Age=0; Path=/; HttpOnly',
        ])
        expect(headers.get('X-Robots-Tag'), `${path} ${status}`).toBe('noindex')
      }
    }
    // Una pagina vera e il redirect di "/" ricordano la lingua, e la pagina si può indicizzare
    for (const response of [fromNuxt(200), fromNuxt(302, '/it')]) {
      const { headers } = finalizeResponse('/', response, 'production')
      expect(headers.getSetCookie()).toHaveLength(3)
      expect(headers.get('X-Robots-Tag')).toBe('index, follow')
    }
  })

  it('ciò che crea il Worker non si conserva, se la route non dice altro', () => {
    const cacheControl = (path: string, response: Response) =>
      finalizeResponse(path, response, 'production').headers.get('Cache-Control')
    const types = [
      'text/html',
      'text/html;charset=utf-8',
      'Text/HTML; charset=utf-8',
      // XHTML è una pagina anche lei
      'application/xhtml+xml',
    ]
    for (const type of types) {
      expect(cacheControl('/it/account', html({ 'Content-Type': type })), type).toBe('no-store')
    }
    // Anche i redirect: quello di "/" dipende dalla lingua, quello di un accesso da chi è entrato
    for (const status of [301, 302, 303, 307, 308]) {
      expect(cacheControl('/', html({ Location: '/it' }, status)), String(status)).toBe('no-store')
    }
    // Anche senza corpo: `Response.redirect()` e `new Response(null, …)` non hanno un Content-Type
    for (const status of [301, 302, 303, 307, 308]) {
      const bare = new Response(null, { status, headers: { Location: '/it/account' } })
      expect(cacheControl('/entra', bare), `${status} senza corpo`).toBe('no-store')
    }
    for (const own of ['public, max-age=60', 's-maxage=60, stale-while-revalidate', 'private']) {
      expect(cacheControl('/it/prezzi', html({ 'Cache-Control': own }))).toBe(own)
      expect(cacheControl('/', html({ 'Cache-Control': own, Location: '/it' }, 301))).toBe(own)
      const bare = new Response(null, {
        status: 301,
        headers: { Location: '/it', 'Cache-Control': own },
      })
      expect(cacheControl('/vecchia', bare)).toBe(own)
    }
    // Anche ciò che non è una pagina: una ricevuta in PDF o un'esportazione hanno dati di chi le chiede
    for (const type of ['text/plain', 'application/pdf', 'image/webp', 'application/json']) {
      const file = (headers = {}) =>
        new Response('x', { headers: { 'Content-Type': type, ...headers } })
      expect(cacheControl('/ricevuta', file()), type).toBe('no-store')
      expect(cacheControl('/listino', file({ 'Cache-Control': 'public, max-age=60' })), type).toBe(
        'public, max-age=60',
      )
    }
    expect(cacheControl('/avviso', new Response(null, { status: 204 }))).toBe('no-store')
    // Un'intestazione vuota non dice nulla: chi la scrive per "togliere" la cache lascerebbe decidere
    // al browser e a ogni cache in mezzo, come se non ci fosse
    for (const empty of ['', ' ', '\t']) {
      expect(cacheControl('/it/account', html({ 'Cache-Control': empty })), 'vuota').toBe(
        'no-store',
      )
      const moved = html({ 'Cache-Control': empty, Location: '/it/account' }, 301)
      expect(cacheControl('/entra', moved), 'vuota, su un redirect').toBe('no-store')
    }
  })

  it('un 304 non è un errore: aggiorna la copia del browser senza rovinarla', async () => {
    const own = {
      ETag: '"a"',
      'Cache-Control': 'private, max-age=60',
      // Come le lascia il plugin quando la pagina non viene rifatta: quelle del sito, senza hash
      'Content-Security-Policy': serializeCsp(security.csp),
      'Referrer-Policy': security.headers['Referrer-Policy']!,
      'X-Powered-By': 'Nuxt',
    }
    for (const path of ['/api/avatar', '/it/prezzi']) {
      const result = finalizeResponse(
        path,
        new Response(null, { status: 304, headers: own }),
        'preview',
      )
      expect(result.status, path).toBe(304)
      expect(await result.text()).toBe('')
      expect(result.headers.get('Cache-Control'), path).toBe('private, max-age=60')
      expect(result.headers.get('ETag')).toBe('"a"')
      // Nella copia restano quelli della risposta intera: gli hash degli script, un `no-referrer`
      for (const name of ['Content-Security-Policy', 'Referrer-Policy', 'X-Powered-By']) {
        expect(result.headers.has(name), `${path} ${name}`).toBe(false)
      }
      expect(result.headers.get('X-Content-Type-Options')).toBe('nosniff')
      expect(result.headers.get('X-Robots-Tag')).toBe('noindex')
    }
    // Un redirect di un'API non è un 304: resta fuori da ogni cache
    const redirect = new Response(null, {
      status: 302,
      headers: { Location: '/it', 'Cache-Control': 'public, max-age=60' },
    })
    expect(finalizeResponse('/api/esci', redirect, 'production').headers.get('Cache-Control')).toBe(
      'no-store',
    )
  })

  it('tiene fuori dai motori di ricerca solo l’anteprima', () => {
    expect(finalizeResponse('/', html(), 'preview').headers.get('X-Robots-Tag')).toBe('noindex')
    expect(finalizeResponse('/', html(), 'production').headers.has('X-Robots-Tag')).toBe(false)
  })
})

describe('ambiente', () => {
  it('se manca o è sconosciuto vale produzione', () => {
    expect(resolveAppEnv('development')).toBe('development')
    expect(resolveAppEnv('preview')).toBe('preview')
    for (const value of [undefined, null, '', 'dev', 'Development', 'staging', 1, {}]) {
      expect(resolveAppEnv(value)).toBe('production')
    }
  })
})

describe('describeError', () => {
  it('non riporta mai il messaggio, che può contenere dati personali', () => {
    const cause = new TypeError('utente mario@rossi.example non valido')
    const result = describeError(new Error('mario@rossi.example', { cause }))
    expect(result.type).toBe('TypeError')
    expect(result.stack.length).toBeGreaterThan(0)
    expect(JSON.stringify(result)).not.toContain('mario')
    expect(describeError('mario@rossi.example')).toEqual({ type: 'string', stack: [] })
  })
})
