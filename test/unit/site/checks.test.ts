import { describe, expect, it } from 'vitest'
import {
  findConfigProblems,
  findEncodedPagePaths,
  findMissingLegalPages,
  findPublishBlockers,
  findRouteCspProblems,
  findWarnings,
} from '../../../modules/site/checks.ts'
import { resolveSiteDir } from '../../../modules/site/load.ts'
import { resolveMediaBase, usesImageTransformations } from '../../../modules/site/site-data.ts'
import { LOCAL_MEDIA_BASE } from '../../../shared/site/media.ts'
import { BASE_LOG_EVENTS } from '../../../shared/site/log-events-schema.ts'
import { exampleConfig as config } from '../../helpers/site-config.ts'

const legalPaths = Object.values(config.site.legalPages).flatMap(({ it, en }) => [it, en])

describe('findRouteCspProblems', () => {
  const problemsOf = (value: string, header = 'content-security-policy') =>
    findRouteCspProblems({ '/embed/**': { headers: { [header]: value } } })
  const WHERE = 'routeRules "/embed/**" → Content-Security-Policy'
  const missing = (name: string) =>
    `${WHERE} → ${name}: manca, e senza è ammesso tutto (la CSP di una route sostituisce per intero ` +
    'quella del sito)'

  it('ammette quelle strette, comprese quelle consigliate nelle guide', () => {
    for (const csp of [
      "default-src 'none'; sandbox",
      "default-src 'none'",
      'sandbox',
      'sandbox allow-forms; frame-ancestors https://partner.example',
      "default-src 'self'; base-uri 'self'; frame-ancestors https://partner.example;",
      "  Default-Src 'self' ;; script-src 'self' https://cdn.example.com ; base-uri 'none'",
      "default-src 'self'; style-src-attr 'unsafe-inline'; img-src * data:; base-uri 'self'; upgrade-insecure-requests",
    ]) {
      expect(problemsOf(csp), csp).toEqual([])
    }
    expect(findRouteCspProblems({})).toEqual([])
    expect(findRouteCspProblems({ '/it/a': {}, '/it/b': { headers: { 'x-a': '*' } } })).toEqual([])
  })

  it('applica le regole della CSP del sito, e dice quale route è', () => {
    const base = "default-src 'self'; base-uri 'self'"
    expect(problemsOf(`${base}; script-src https://*.example.com`)).toEqual([
      `${WHERE} → script-src: https://*.example.com non è ammesso: qui serve ogni dominio per ` +
        'intero, es. https://cdn.esempio.it',
    ])
    expect(problemsOf(`${base}; script-src https://unpkg.com`)).toEqual([
      expect.stringContaining(
        `${WHERE} → script-src: https://unpkg.com non è ammesso: lì chiunque`,
      ),
    ])
    for (const refused of [
      "script-src 'self' 'unsafe-inline'",
      "SCRIPT-SRC 'self' 'unsafe-eval'",
      'worker-src blob:',
      'script-src *',
      "style-src 'unsafe-inline'",
      "style-src 'UNSAFE-INLINE'",
    ]) {
      expect(problemsOf(`${base}; ${refused}`), refused).toHaveLength(1)
    }
    // Il nome di un'intestazione non distingue maiuscole e minuscole
    for (const header of ['Content-Security-Policy', 'CONTENT-SECURITY-POLICY']) {
      expect(problemsOf(`${base}; script-src *`, header), header).toHaveLength(1)
    }
  })

  it('una CSP di route sostituisce quella del sito: da sola deve bastare', () => {
    // L'errore più facile: volerne cambiare una direttiva e perdere tutte le altre
    expect(problemsOf('frame-ancestors https://partner.example')).toEqual([
      missing('script-src'),
      missing('object-src'),
      missing('base-uri'),
    ])
    expect(problemsOf("default-src 'self'")).toEqual([missing('base-uri')])
    expect(problemsOf('')).toHaveLength(3)
    // Con `allow-scripts` la sandbox lascia girare il codice
    expect(problemsOf('sandbox allow-scripts')).toHaveLength(3)
  })

  it('di una direttiva ripetuta guarda anche le copie che il browser ignora', () => {
    const csp = "default-src 'none'; script-src 'self'; script-src *; base-uri 'none'"
    expect(problemsOf(csp)).toHaveLength(1)
  })

  describe('su una pagina di Nuxt', () => {
    // Come le riceve il modulo: con la lingua, i figli relativi al genitore, i parametri di vue-router
    const pages = [
      { path: '/it' },
      { path: '/it/contatti' },
      { path: '/en/contact' },
      { path: '/it/area', children: [{ path: '' }, { path: 'profilo' }, { path: 'ordini/:id()' }] },
      { path: '/it/prodotti/:slug()' },
      { path: '/en/:pathMatch(.*)*' },
    ]
    // Una CSP che di per sé va bene: il difetto è solo dove è messa
    const VALID = "default-src 'self'; object-src 'none'; base-uri 'self'"
    const covered = (route: string) => {
      const found = findRouteCspProblems(
        { [route]: { headers: { 'Content-Security-Policy': VALID } } },
        pages,
      )
      expect(found.length, route).toBeLessThanOrEqual(1)
      return found[0] ?? null
    }

    it('rifiuta la regola: lì vale quella del sito, o gli script della pagina si fermano', () => {
      expect(covered('/it/contatti')).toBe(
        'routeRules "/it/contatti" → Content-Security-Policy: questa regola arriva a una pagina di ' +
          'Nuxt (/it/contatti), dove non funziona: resa dal Worker la pagina riceve comunque la CSP ' +
          'del sito, prerenderizzata riceve questa senza gli hash dei suoi script, che il browser ' +
          'blocca. Per le pagine cambia site/security.ts; restringi la regola a ciò che non è una ' +
          'pagina (docs/BASE-COMUNE.md, "La CSP di una singola route")',
      )
      // Scritta in un altro modo, o per tutto ciò che sta sotto un percorso
      for (const route of ['/it', '/it/contatti/', '/it/contatti/**', '/it/area/profilo']) {
        expect(covered(route), route).toContain('arriva a una pagina di Nuxt (')
      }
      expect(covered('/it/area/**')).toContain(
        '(/it/area, /it/area/profilo, /it/area/ordini/:id())',
      )
      expect(covered('/it/area/profilo/**')).toContain('(/it/area/profilo)')
      // Una pagina con parametri è compresa quando lo è la sua parte fissa
      expect(covered('/it/prodotti/**')).toContain('(/it/prodotti/:slug())')
      expect(covered('/en/**')).toContain('(/en/contact, /en/:pathMatch(.*)*)')
      expect(covered('/it/a**')).toBeNull()
      expect(covered('/it/**')).toContain('(/it, /it/contatti, /it/area e altre 3)')
      expect(covered('/**')).toContain('(/it, /it/contatti, /en/contact e altre 5)')
    })

    it('non rifiuta una regola che a una pagina non arriva di sicuro', () => {
      for (const route of [
        ...[
          '/allegati/**',
          '/api/**',
          '/widget',
          '/it/contatti-vecchi',
          '/it/contatt',
          '/IT/contatti',
        ],
        // Un solo indirizzo di una pagina che ne ha molti: può rispondere un gestore
        ...['/it/prodotti/listino.pdf', '/en/feed.xml', '/it/area/ordini/1'],
        // Una regola con parametri non si sa dove arrivi
        ...['/it/*/x', '/it/:lingua'],
      ]) {
        expect(covered(route), route).toBeNull()
      }
    })

    it('alle regole senza una CSP non guarda, e i difetti della CSP li dice comunque', () => {
      const rules = {
        '/it/contatti': { headers: { 'Referrer-Policy': 'no-referrer' }, prerender: true },
        '/it/**': { headers: { 'cache-control': 'public, max-age=60' } },
      }
      expect(findRouteCspProblems(rules, pages)).toEqual([])
      const bad = { '/it': { headers: { 'content-security-policy': 'script-src *' } } }
      expect(findRouteCspProblems(bad, pages)).toHaveLength(4)
      // Senza l'elenco delle pagine resta il controllo delle fonti
      expect(findRouteCspProblems(bad)).toHaveLength(3)
    })
  })
})

describe('findConfigProblems', () => {
  it('non trova problemi nella configurazione del template', () => {
    expect(findConfigProblems(config)).toEqual([])
  })

  it('indica file, campo e motivo', () => {
    const broken = { ...config, company: { ...config.company, partitaIva: '12345678901' } }
    expect(findConfigProblems(broken)).toEqual([
      expect.stringMatching(/^site\/company\.ts → partitaIva: partita IVA non valida/),
    ])
  })

  it.each(["'unsafe-inline'", "'unsafe-eval'"])('vieta %s negli script', (source) => {
    const security = {
      ...config.security,
      csp: { ...config.security.csp, 'script-src': ["'self'", source] },
    }
    expect(findConfigProblems({ ...config, security })).toHaveLength(1)
  })

  // Dove si esegue codice il messaggio dice anche cosa è ammesso: chi lo legge deve sapere cosa scrivere
  const ALLOWED = ": qui valgono solo 'self', 'none' e domini https:// per intero (docs/COOKIE.md)"
  it.each([
    ['style-src', "'unsafe-inline'", ''],
    ['style-src-elem', "'unsafe-inline'", ''],
    ['style-src', "'unsafe-eval'", ''],
    // Il browser non distingue maiuscole e minuscole nelle parole chiave
    ['style-src', "'Unsafe-Inline'", ''],
    ['default-src', "'unsafe-inline'", ALLOWED],
    ['worker-src', "'unsafe-eval'", ALLOWED],
    ['worker-src', 'blob:', ALLOWED],
    ['script-src', 'blob:', ALLOWED],
    ['script-src', 'data:', ALLOWED],
    ['default-src', 'data:', ALLOWED],
    ['child-src', 'blob:', ALLOWED],
  ])('vieta in %s la fonte %s', (directive, source, hint) => {
    const security = {
      ...config.security,
      csp: { ...config.security.csp, [directive]: ["'self'", source] },
    }
    expect(findConfigProblems({ ...config, security })).toEqual([
      `site/security.ts → ${directive}: ${source} non è ammesso${hint}`,
    ])
  })

  const UNSAFE_FOR_CODE = [
    ...['*', 'https:', 'http:', 'data:', 'blob:', 'filesystem:', 'wss:'],
    ...["'unsafe-hashes'", "'strict-dynamic'", "'unsafe-inline'", "'unsafe-eval'"],
    ...["'nonce-abc'", "'sha256-abc='", "'report-sample'", "'UNSAFE-INLINE'", 'HTTPS:'],
    ...['http://cdn.example.com', 'wss://cdn.example.com', 'cdn.example.com', 'https://com'],
    ...['https://*', 'https://*.com', 'https://*.example.com', 'https://cdn.example.com:*'],
    ...["'self' *", "'self'; script-src *", "'self',*", ''],
    // Dopo il dominio non c'è altro: dietro una porta o un percorso passerebbe una seconda fonte
    ...['https://cdn.example.com:8443', 'https://cdn.example.com/', 'https://cdn.example.com/a.js'],
    ...['https://cdn.example.com/ *', "https://cdn.example.com/a 'unsafe-inline'"],
  ]
  const CODE_DIRECTIVES = [
    ...['script-src', 'script-src-elem', 'script-src-attr', 'worker-src', 'child-src'],
    ...['default-src', 'object-src', 'base-uri'],
  ]
  const withCsp = (directive: string, sources: string[]) => ({
    ...config,
    security: { ...config.security, csp: { ...config.security.csp, [directive]: sources } },
  })
  const withService = (csp: Record<string, string[]>) => ({
    ...config,
    site: {
      ...config.site,
      thirdPartyServices: [
        { id: 'stats', name: 'Stats', category: 'necessary' as const, csp: csp as object },
      ],
    },
  })

  it.each(CODE_DIRECTIVES)(
    'in %s ammette solo il sito e domini scritti per intero',
    (directive) => {
      const passed = UNSAFE_FOR_CODE.filter(
        (source) => findConfigProblems(withCsp(directive, ["'self'", source])).length === 0,
      )
      expect(passed).toEqual([])
      for (const sources of [
        ["'none'"],
        ["'self'", 'https://cdn.example.com', 'https://a-b.c.it'],
      ]) {
        expect(findConfigProblems(withCsp(directive, sources)), sources.join()).toEqual([])
      }
    },
  )

  // Un indirizzo per voce dell'elenco, com'è scritto nelle guide dei servizi
  const SHARED = [
    ...['https://cdn.jsdelivr.net', 'https://esm.run', 'https://unpkg.com', 'https://esm.sh'],
    ...['https://jspm.dev', 'https://ga.jspm.io', 'https://cdn.skypack.dev'],
    ...['https://cdn.statically.io', 'https://raw.githack.com', 'https://cdnjs.cloudflare.com'],
    ...['https://ajax.googleapis.com', 'https://raw.githubusercontent.com', 'https://gitlab.com'],
    ...['https://nome.github.io', 'https://nome.gitlab.io', 'https://nome.pages.dev'],
    ...['https://nome.account.workers.dev', 'https://nome.vercel.app', 'https://nome.netlify.app'],
    ...['https://nome.web.app', 'https://nome.firebaseapp.com', 'https://nome.surge.sh'],
    ...['https://nome.herokuapp.com', 'https://nome.onrender.com', 'https://pub-0a1b.r2.dev'],
    ...['https://storage.googleapis.com', 'https://nome.storage.googleapis.com'],
    ...['https://firebasestorage.googleapis.com', 'https://nome.blob.core.windows.net'],
    ...['https://nome.fra1.digitaloceanspaces.com', 'https://f000.backblazeb2.com'],
    ...['https://s3.amazonaws.com', 'https://nome.s3.amazonaws.com'],
    ...['https://nome.s3.eu-south-1.amazonaws.com', 'https://nome.s3-eu-west-1.amazonaws.com'],
    ...['https://s3.dualstack.eu-west-1.amazonaws.com'],
    ...['https://nome.s3-website-eu-west-1.amazonaws.com'],
    ...['https://nome.s3.cn-north-1.amazonaws.com.cn', 'https://nome.z6.web.core.windows.net'],
    ...['https://commondatastorage.googleapis.com'],
  ]
  /** Nomi che somigliano a quelli qui sopra ma hanno un solo proprietario */
  const NOT_SHARED = [
    ...['https://www.googletagmanager.com', 'https://maps.googleapis.com', 'https://js.stripe.com'],
    ...['https://notgithub.io', 'https://unpkg.com.example.com', 'https://cdnjs.example.com'],
    ...['https://mys3.amazonaws.com', 'https://challenges.cloudflare.com'],
  ]
  const EXECUTING = ['script-src', 'script-src-elem', 'script-src-attr', 'worker-src']

  it.each(EXECUTING)('in %s rifiuta i domini su cui pubblica chiunque', (directive) => {
    const passed = SHARED.filter(
      (source) => findConfigProblems(withCsp(directive, ["'self'", source])).length === 0,
    )
    expect(passed).toEqual([])
    expect(findConfigProblems(withCsp(directive, NOT_SHARED))).toEqual([])
  })

  it('di un dominio condiviso dice cosa fare al suo posto, una volta sola', () => {
    const reason =
      'https://cdn.jsdelivr.net non è ammesso: lì chiunque può pubblicare un file, quindi vale come ' +
      "un jolly. Porta lo script nel sito e servilo da 'self' (docs/COOKIE.md)"
    expect(findConfigProblems(withCsp('script-src', ['https://cdn.jsdelivr.net']))).toEqual([
      `site/security.ts → script-src: ${reason}`,
    ])
    expect(findConfigProblems(withService({ 'script-src': ['https://cdn.jsdelivr.net'] }))).toEqual(
      [`site/site.ts → servizio "stats" → script-src: ${reason}`],
    )
  })

  it('un dominio condiviso resta ammesso dove non arriva codice', () => {
    for (const directive of ['style-src', 'img-src', 'font-src', 'connect-src', 'frame-src']) {
      expect(findConfigProblems(withCsp(directive, SHARED)), directive).toEqual([])
      expect(findConfigProblems(withService({ [directive]: SHARED })), directive).toEqual([])
    }
  })

  it('guarda default-src e child-src solo quando valgono per il codice', () => {
    const shared = 'https://unpkg.com'
    // Scritte qui: un progetto può non averle in site/security.ts
    const own = { 'script-src': ["'self'"], 'worker-src': ["'self'"] }
    const csp = (changes: Record<string, string[]>, ...removed: string[]) => ({
      ...config,
      security: {
        ...config.security,
        csp: Object.fromEntries(
          Object.entries({ ...config.security.csp, ...own, ...changes }).filter(
            ([name]) => !removed.includes(name),
          ),
        ),
      },
    })
    // Con script-src e worker-src default-src vale solo per il resto, es. i font
    expect(findConfigProblems(csp({ 'default-src': [shared] }))).toEqual([])
    expect(findConfigProblems(csp({ 'default-src': [shared] }, 'script-src'))).toEqual([
      expect.stringMatching(/^site\/security\.ts → default-src: https:\/\/unpkg\.com/),
    ])
    expect(findConfigProblems(csp({ 'child-src': [shared] }))).toEqual([])
    expect(findConfigProblems(csp({ 'child-src': [shared] }, 'worker-src'))).toHaveLength(1)
  })

  it('ammette ’wasm-unsafe-eval’ solo in script-src', () => {
    const source = "'wasm-unsafe-eval'"
    expect(findConfigProblems(withCsp('script-src', ["'self'", source]))).toEqual([])
    for (const directive of CODE_DIRECTIVES.filter((name) => name !== 'script-src')) {
      expect(findConfigProblems(withCsp(directive, [source])), directive).toHaveLength(1)
    }
  })

  it('applica la stessa regola agli script di un servizio, non alle altre risorse', () => {
    for (const source of UNSAFE_FOR_CODE) {
      expect(findConfigProblems(withService({ 'script-src': [source] })), source).toContainEqual(
        expect.stringContaining('script-src'),
      )
    }
    expect(findConfigProblems(withService({ 'script-src': ['https://*.example.com'] }))).toEqual([
      'site/site.ts → servizio "stats" → script-src: https://*.example.com non è ammesso: ' +
        'qui serve ogni dominio per intero, es. https://cdn.esempio.it',
    ])
    // Le statistiche scrivono da domini che cambiano: lì non arriva codice
    const real = {
      'script-src': ['https://www.googletagmanager.com'],
      'connect-src': ['https://*.google-analytics.com', 'wss://live.example.com'],
      'img-src': ['https://*.google-analytics.com'],
    }
    expect(findConfigProblems(withService(real))).toEqual([])
  })

  it('non lascia aggirare il controllo con il nome della direttiva o con una fonte composta', () => {
    for (const name of ['Script-Src', 'script-src *; x', 'img-src ']) {
      expect(findConfigProblems(withCsp(name, ["'self'"])), name).toHaveLength(1)
    }
    for (const source of ["'self'; script-src-elem *", 'https://a.it https://b.it', "'self',x"]) {
      expect(findConfigProblems(withCsp('img-src', [source])), source).toHaveLength(1)
    }
  })

  it('chiede le direttive senza le quali è ammesso tutto', () => {
    const without = (...names: string[]) => ({
      ...config,
      security: {
        ...config.security,
        csp: Object.fromEntries(
          Object.entries(config.security.csp).filter(([name]) => !names.includes(name)),
        ),
      },
    })
    expect(findConfigProblems(without('base-uri'))).toEqual([
      'site/security.ts → base-uri: manca, e senza è ammesso tutto',
    ])
    expect(findConfigProblems(without('default-src', 'script-src', 'object-src'))).toHaveLength(2)
    // default-src le sostituisce
    expect(findConfigProblems(without('script-src', 'object-src', 'worker-src'))).toEqual([])
    expect(findConfigProblems(without('default-src'))).toEqual([])
  })

  it('ammette unsafe-inline solo per gli attributi style e data: solo dove non si esegue codice', () => {
    expect(config.security.csp['style-src-attr']).toEqual(["'unsafe-inline'"])
    expect(config.security.csp['img-src']).toContain('data:')
    const security = {
      ...config.security,
      csp: { ...config.security.csp, 'font-src': ["'self'", 'data:'], 'media-src': ['blob:'] },
    }
    expect(findConfigProblems({ ...config, security })).toEqual([])
  })

  it('segnala cookie ripetuti nel registro', () => {
    const cookies = [...config.cookies, config.cookies[0]!]
    expect(findConfigProblems({ ...config, cookies })[0]).toContain('cookie ripetuto')
  })

  it('segnala un servizio la cui categoria non compare mai nel banner', () => {
    const service = { id: 'stats', name: 'Stats', category: 'analytics' as const, csp: {} }
    const site = { ...config.site, thirdPartyServices: [service] }
    expect(findConfigProblems({ ...config, site })).toEqual([expect.stringContaining('"stats"')])

    const cookies = [
      ...config.cookies,
      { ...config.cookies[0]!, name: '_stats', category: 'analytics' as const },
    ]
    expect(findConfigProblems({ ...config, site, cookies })).toEqual([])
  })

  it('segnala finestre dei limiti oltre le 24 ore', () => {
    const limits = {
      ...config.limits,
      quotas: { troppoLunga: { windows: [{ limit: 1, seconds: 86_401 }] } },
    }
    expect(findConfigProblems({ ...config, limits })[0]).toContain('24 ore')
  })

  it('segnala un tetto di classe oltre quello globale e una soglia di spam non oltre maxLinks', () => {
    const { email, content } = config.limits
    const limits = {
      ...config.limits,
      email: { ...email, ceilings: { ...email.ceilings, notification: email.dailyCap + 1 } },
      content: { ...content, spamLinks: content.maxLinks },
    }
    expect(findConfigProblems({ ...config, limits })).toEqual([
      expect.stringContaining('email.ceilings.notification'),
      expect.stringContaining('content.spamLinks'),
    ])
  })

  it('un endpoint esentato dal controllo dell’origine deve dire perché', () => {
    const exempt = (reason: string) => {
      const webhook = { contentTypes: ['application/json' as const], maxBodyBytes: 1024 }
      const { request } = config.limits
      const endpoints = {
        ...request.endpoints,
        '/api/webhook': { ...webhook, origin: { exempt: true as const, reason } },
      }
      const limits = { ...config.limits, request: { ...request, endpoints } }
      return findConfigProblems({ ...config, limits })
    }
    expect(exempt('chiamato dal provider, firmato con un segreto')).toEqual([])
    expect(exempt('ok')).toEqual([expect.stringContaining('/api/webhook')])
  })

  it('segnala una challenge che scadrebbe durante l’attesa minima del form', () => {
    const limits = {
      ...config.limits,
      altcha: { ...config.limits.altcha, ttlSeconds: 60 },
      form: { ...config.limits.form, minSeconds: 30 },
    }
    expect(findConfigProblems({ ...config, limits })).toEqual([
      expect.stringContaining('altcha.ttlSeconds'),
    ])
  })

  it.each([
    'Servizio_giu',
    'servizio-giu',
    'servizio giu',
    'servizio.giu',
    '_servizio',
    'servizio_',
    'servizio__giu',
    '1_servizio',
    'mario@posta.test',
    'città',
    'a'.repeat(51),
    '',
  ])('rifiuta il nome di evento "%s"', (name) => {
    expect(findConfigProblems({ ...config, logEvents: ['servizio_giu', name] })).toEqual([
      expect.stringMatching(/^site\/log-events\.ts → 1: /),
    ])
  })

  it.each([...BASE_LOG_EVENTS, 'server_error', 'undeclared_event'])(
    'rifiuta un evento del progetto con il nome di uno della base: %s',
    (name) => {
      expect(findConfigProblems({ ...config, logEvents: [name] })).toEqual([
        `site/log-events.ts → 0: "${name}" è già un evento della base`,
      ])
    },
  )

  it('rifiuta un evento dichiarato due volte e un file senza elenco', () => {
    const logEvents = ['servizio_giu', 'pulizia_2_finita', 'servizio_giu']
    expect(findConfigProblems({ ...config, logEvents })).toEqual([
      'site/log-events.ts → 2: evento ripetuto: servizio_giu',
    ])
    const missing = undefined as unknown as string[]
    expect(findConfigProblems({ ...config, logEvents: missing })).toEqual([
      expect.stringMatching(/^site\/log-events\.ts → \(file\): /),
    ])
  })

  it('segnala un dominio scritto con https:// e una lingua di default non attiva', () => {
    const site = { ...config.site, domain: 'https://www.azienda.example', locales: ['en' as const] }
    expect(findConfigProblems({ ...config, site })).toHaveLength(2)
  })

  const { email, legalPages } = config.site
  it.each([
    ['un colore che non è #rrggbb', { themeColor: 'rosso' }, 'themeColor'],
    ['una versione della policy sotto 1', { policyVersion: 0 }, 'policyVersion'],
    [
      'un destinatario che non è un indirizzo',
      { email: { ...email, contactRecipient: 'ufficio' } },
      'email.contactRecipient',
    ],
    [
      'un mittente che non è un indirizzo',
      { email: { ...email, sender: { ...email.sender, address: 'noreply' } } },
      'email.sender.address',
    ],
    [
      'un nome del mittente oltre 70 caratteri',
      { email: { ...email, sender: { ...email.sender, name: 'a'.repeat(71) } } },
      'email.sender.name',
    ],
    [
      'una pagina legale senza la lingua davanti',
      { legalPages: { ...legalPages, privacy: { it: '/privacy', en: '/en/privacy' } } },
      'legalPages.privacy.it',
    ],
    [
      'una pagina legale che finisce con /',
      { legalPages: { ...legalPages, privacy: { it: '/it/privacy', en: '/en/privacy/' } } },
      'legalPages.privacy.en',
    ],
  ])('in site.ts segnala %s', (_case, changes, field) => {
    const site = { ...config.site, ...changes }
    expect(findConfigProblems({ ...config, site })).toEqual([
      expect.stringContaining(`site/site.ts → ${field}:`),
    ])
  })

  it('di un servizio accetta solo origini https:// o wss:// senza percorso, e un id di minuscole', () => {
    // Anche dove non arriva codice: lì il controllo sulle fonti lascerebbe passare `*` e `data:`
    const sources = ['http://stats.example.com', 'https://stats.example.com/a.gif', 'data:', '*']
    for (const source of sources) {
      expect(findConfigProblems(withService({ 'img-src': [source] })), source).toContainEqual(
        expect.stringContaining('site/site.ts → thirdPartyServices.0.csp.img-src.0:'),
      )
    }
    const [service] = withService({}).site.thirdPartyServices
    const site = { ...config.site, thirdPartyServices: [{ ...service!, id: 'Stats 1' }] }
    expect(findConfigProblems({ ...config, site })).toEqual([
      expect.stringContaining('site/site.ts → thirdPartyServices.0.id:'),
    ])
  })
})

describe('findMissingLegalPages', () => {
  it('elenca le pagine dichiarate ma non create', () => {
    expect(findMissingLegalPages(config.site, [{ path: '/it' }])).toHaveLength(legalPaths.length)
  })

  it('riconosce pagine semplici, annidate e dinamiche', () => {
    const simple = legalPaths.map((path) => ({ path }))
    expect(findMissingLegalPages(config.site, simple)).toEqual([])

    const nested = ['it', 'en'].map((locale) => ({
      path: `/${locale}`,
      children: legalPaths
        .filter((path) => path.startsWith(`/${locale}/`))
        .map((path) => ({ path: path.slice(4) })),
    }))
    expect(findMissingLegalPages(config.site, nested)).toEqual([])

    const dynamic = [{ path: '/it/:slug()' }, { path: '/en/:slug()' }]
    expect(findMissingLegalPages(config.site, dynamic)).toEqual([])
  })

  it('una rotta "cattura tutto" non vale come pagina legale', () => {
    const catchAll = [{ path: '/it/:slug(.*)*' }, { path: '/en/:slug(.*)*' }]
    expect(findMissingLegalPages(config.site, catchAll)).toHaveLength(legalPaths.length)
  })

  it('controlla solo le lingue attive', () => {
    const site = { ...config.site, locales: ['it' as const] }
    const missing = findMissingLegalPages(site, [])
    expect(missing).toHaveLength(Object.keys(site.legalPages).length)
    expect(missing.every((entry) => entry.startsWith('/it/'))).toBe(true)
  })

  it('controlla anche le pagine aggiunte dal progetto (es. termini)', () => {
    const terms = { it: '/it/termini', en: '/en/terms' }
    const site = { ...config.site, legalPages: { ...config.site.legalPages, terms } }
    const pages = legalPaths.map((path) => ({ path }))
    expect(findMissingLegalPages(site, pages)).toEqual(['/it/termini (terms)', '/en/terms (terms)'])
  })
})

describe('findEncodedPagePaths', () => {
  it('accetta gli indirizzi scritti senza caratteri da codificare, anche con parametri', () => {
    const pages = [
      { path: '/' },
      { path: '/it' },
      { path: '/it/chi-siamo' },
      { path: '/it/listino_2026.v2~bozza' },
      { path: '/it/prodotti/:id(\\d+)' },
      { path: '/en/:slug(.*)*' },
      { path: '/it/area', children: [{ path: 'profilo' }, { path: ':scheda?' }] },
    ]
    expect(findEncodedPagePaths(pages)).toEqual([])
  })

  it('elenca quelli con lettere accentate, spazi o `%`, come li ha scritti chi ha fatto la pagina', () => {
    const pages = [
      // Un file `caffè.vue`: Nuxt passa il percorso già codificato
      { path: '/it/caff%C3%A8' },
      // Un percorso tradotto, scritto in `definePageMeta`
      { path: '/it/tè-verde' },
      { path: '/en/about us' },
      { path: '/it/sconto-100%' },
      { path: '/it/ok' },
    ]
    expect(findEncodedPagePaths(pages)).toEqual([
      '/it/caffè',
      '/it/tè-verde',
      '/en/about us',
      '/it/sconto-100%',
    ])
  })

  it('guarda anche le pagine annidate, e nomina ogni indirizzo una volta', () => {
    const pages = [
      { path: '/it/società', children: [{ path: 'chi-siamo' }, { path: 'attività' }] },
      { path: '/it/societ%C3%A0' },
    ]
    expect(findEncodedPagePaths(pages)).toEqual([
      '/it/società',
      '/it/società/chi-siamo',
      '/it/società/attività',
    ])
  })
})

describe('findPublishBlockers', () => {
  const ready = {
    ...config,
    company: { ...config.company, isExample: false },
    site: { ...config.site, workerName: 'mio-sito', mediaDomain: 'media.azienda.example' },
  }

  it('blocca un sito vero con il nome della base o del template: prenderebbe il posto di un altro', () => {
    const templates = [{ workerName: 'mio-template', examples: {} }]
    for (const workerName of ['web-base', 'mio-template']) {
      const forgotten = { ...ready, site: { ...ready.site, workerName } }
      expect(findPublishBlockers(forgotten, [], {}, templates), workerName).toEqual([
        expect.stringMatching(new RegExp(`site/site\\.ts → workerName: .*"${workerName}"`)),
      ])
      // Con i dati di esempio è la base, o il template stesso: il nome è il suo
      const example = { ...forgotten, company: { ...ready.company, isExample: true } }
      expect(findPublishBlockers(example, [], {}, templates), workerName).toHaveLength(1)
    }
    expect(findPublishBlockers(ready, [], {}, templates)).toEqual([])
  })

  it('non blocca un sito completo', () => {
    expect(findPublishBlockers(ready, [], {})).toEqual([])
  })

  it('blocca dati di esempio, pagine legali mancanti e dominio delle immagini assente', () => {
    expect(findPublishBlockers(config, ['/it/privacy (privacy)'], {})).toHaveLength(3)
  })

  it('blocca un build con una configurazione diversa da site/, anche se completa', () => {
    expect(findPublishBlockers(ready, [], { SITE_DIR: 'altro' })).toEqual([
      expect.stringContaining('SITE_DIR'),
    ])
  })
})

describe('findWarnings', () => {
  const image = {
    hash: '0123456789abcdef',
    width: 10,
    height: 10,
    widths: [10],
    color: '#000000',
    decorative: false,
    alt: { it: 'Testo', en: '' },
  }

  it('segnala un alt mancante anche in una sola lingua, ma non per le immagini decorative', () => {
    const media = { foto: image, sfondo: { ...image, decorative: true } }
    expect(findWarnings({ ...config, media })).toEqual([expect.stringContaining('foto')])
  })
})

describe('resolveSiteDir', () => {
  it('usa sempre site/, salvo nei test espliciti', () => {
    expect(resolveSiteDir('/p', {})).toBe('/p/site')
    expect(resolveSiteDir('/p', { SITE_DIR: 'altro' })).toBe('/p/altro')
  })
})

describe('origine delle immagini', () => {
  const domain = 'media.azienda.example'
  const site = { mediaDomain: domain, imageTransformations: true }

  it('è il dominio del bucket, oppure il Worker locale se non è configurato', () => {
    expect(resolveMediaBase(domain, {})).toBe(`https://${domain}`)
    expect(resolveMediaBase(null, {})).toBe(LOCAL_MEDIA_BASE)
  })

  it('MEDIA_LOCAL usa le immagini locali, ma impedisce di pubblicare', () => {
    expect(resolveMediaBase(domain, { MEDIA_LOCAL: 'true' })).toBe(LOCAL_MEDIA_BASE)
    const ready = {
      ...config,
      company: { ...config.company, isExample: false },
      site: { ...config.site, workerName: 'mio-sito', mediaDomain: domain },
    }
    expect(findPublishBlockers(ready, [], { MEDIA_LOCAL: 'true' })).toEqual([
      expect.stringContaining('MEDIA_LOCAL'),
    ])
  })

  it('le trasformazioni di Cloudflare restano spente in sviluppo', () => {
    expect(usesImageTransformations(site, { NODE_ENV: 'production' })).toBe(true)
    expect(usesImageTransformations(site, { NODE_ENV: 'development' })).toBe(false)
    expect(usesImageTransformations({ ...site, mediaDomain: null }, {})).toBe(false)
  })
})
