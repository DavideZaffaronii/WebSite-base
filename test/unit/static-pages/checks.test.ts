import { describe, expect, it } from 'vitest'
import {
  findDynamicPages,
  findUnreachablePages,
  fixedPaths,
  mergeRedirects,
  pagePaths,
} from '../../../modules/static-pages/checks.ts'
import { localeInPath, notFoundFile } from '../../../shared/site/not-found.ts'

describe('pagine da prerenderizzare', () => {
  const pages = [
    { path: '/it' },
    { path: '/it/servizi', children: [{ path: '' }, { path: 'dettaglio' }] },
    { path: '/it/blog/:slug()' },
  ]

  it('percorsi completi, anche annidati e senza doppioni', () => {
    expect(pagePaths(pages)).toEqual([
      '/it',
      '/it/servizi',
      '/it/servizi/dettaglio',
      '/it/blog/:slug()',
    ])
  })

  it('quelle con un parametro non hanno un indirizzo solo', () => {
    expect(fixedPaths(pagePaths(pages))).toEqual(['/it', '/it/servizi', '/it/servizi/dettaglio'])
  })
})

describe('pagine senza un file', () => {
  it.each([
    ['/it/prezzi', '/it/prezzi', true],
    ['/it/prezzi', '/it/prezzi/annuali', false],
    ['/it/a.b', '/it/axb', false],
    ['/it/blog/:slug()', '/it/blog/primo', true],
    ['/it/blog/:slug()', '/it/blog', false],
    ['/it/blog/:slug()', '/it/blog/primo/commenti', false],
    ['/it/blog/:slug?', '/it/blog', true],
    ['/it/guide/:slug(.*)*', '/it/guide', true],
    ['/it/guide/:slug(.*)*', '/it/guide/a/b', true],
    ['/it/guide/:slug(.*)+', '/it/guide', false],
    ['/it/guide/:slug(.*)+', '/it/guide/a/b', true],
  ])('%s creata da %s: %s', (page, file, isStatic) => {
    expect(findDynamicPages([page], [file])).toEqual(isStatic ? [] : [page])
  })

  it('il file di un’altra pagina non vale per una pagina con un parametro', () => {
    const pages = ['/it/contatti', '/it/:slug()']
    expect(findDynamicPages(pages, ['/it/contatti'])).toEqual(['/it/:slug()'])
    expect(findDynamicPages(pages, ['/it/contatti', '/it/novita'])).toEqual([])
  })

  it('un file vale solo per la pagina che gli corrisponde meglio', () => {
    const pages = ['/it/:slug(.*)*', '/it/:sezione()/:slug()', '/it/blog/:slug()']
    expect(findDynamicPages(pages, ['/it/blog/primo'])).toEqual(pages.slice(0, 2))
    expect(findDynamicPages(pages, ['/it/blog/primo', '/it/guide/uno'])).toEqual(pages.slice(0, 1))
    expect(findDynamicPages(pages, ['/it/blog/primo', '/it/guide/uno', '/it/a/b/c'])).toEqual([])
  })
})

describe('pagine dinamiche che il browser non può aprire', () => {
  const page = '/it/disponibilita'
  const unreachable = (routing: Parameters<typeof findUnreachablePages>[1][string]) =>
    findUnreachablePages([page], { production: routing })

  it('con il 404 statico', () => {
    expect(unreachable({ not_found_handling: '404-page' })).toEqual([`${page} (production)`])
    expect(unreachable({ not_found_handling: 'single-page-application' })).toHaveLength(1)
    expect(unreachable({ not_found_handling: '404-page', run_worker_first: false })).toHaveLength(1)
  })

  it('non se le pagine mancanti arrivano al Worker', () => {
    expect(unreachable({ not_found_handling: 'none' })).toEqual([])
    expect(unreachable({})).toEqual([])
  })

  it.each([
    [true, true],
    [['/api/*'], false],
    [['/api/*', '/it/disponibilita'], true],
    [['/it/*'], true],
    [['/it/*', '!/it/disp*'], false],
  ])('con run_worker_first %j: raggiungibile %s', (rules, isReachable) => {
    const routing = { not_found_handling: '404-page', run_worker_first: rules }
    expect(unreachable(routing)).toHaveLength(isReachable ? 0 : 1)
  })

  it('indica ogni ambiente in cui succede', () => {
    const environments = {
      '': { not_found_handling: '404-page' },
      production: { not_found_handling: 'none' },
      preview: { not_found_handling: '404-page' },
    }
    expect(findUnreachablePages([page], environments)).toEqual([
      `${page} (locale)`,
      `${page} (preview)`,
    ])
  })
})

describe('_redirects', () => {
  const to = (target: string, statusCode = 307) => ({ redirect: { to: target, statusCode } })

  it('contiene i redirect di routeRules, prima quelli senza parti variabili', () => {
    const rules = {
      '/vecchio/**': to('/it/nuovo/**', 301),
      '/sitemap.xml': to('/sitemap_index.xml'),
      '/sitemap.xml/_payload.json': to('/sitemap_index.xml'),
      '/it/prezzi': {},
    }
    expect(mergeRedirects('', rules)).toBe(
      '/vecchio /it/nuovo 301\n/vecchio/ /it/nuovo 301\n/sitemap.xml /sitemap_index.xml 307\n/vecchio/* /it/nuovo/:splat 301\n',
    )
  })

  it.each([
    ['/a', to('/b\n/it https://altro.example', 301), 'spazi'],
    ['/a b', to('/it', 301), 'spazi'],
    ['/a', to('/it', 200), 'stato 200'],
    ['/a', to('', 301), 'destinazione'],
    // `/vecchio//altro.example` porterebbe a `//altro.example`, cioè fuori dal sito
    ['/vecchio/**', to('/**', 301), 'fuori dal sito'],
  ])('rifiuta %j → %j (%s)', (from, rule, reason) => {
    expect(() => mergeRedirects('', { [from]: rule })).toThrow(reason)
  })

  // Se il sito di arrivo si sceglie nell'indirizzo, un link con il dominio del cliente porta dove vuole
  // chi lo ha scritto: `/vai/altro.example` finirebbe su `https://altro.example`
  it.each([
    ['/vai/**', to('https://**', 301), 'dominio'],
    ['/vai/**', to('https://shop.example**', 301), 'dominio'],
    ['/vai/**', to('//**', 301), 'fuori dal sito'],
    ['/vai/**', to('/**/pagina', 301), 'fuori dal sito'],
    ['/a', to('/:splat', 301), 'fuori dal sito'],
    ['/a', to('//altro.example/x', 301), 'fuori dal sito'],
    ['/a', to('/\\altro.example', 301), 'barra rovesciata'],
    ['/a', to('http://altro.example/', 301), 'https://'],
    ['/a', to('javascript:alert(1)', 301), 'https://'],
    ['/a', to('it/pagina', 301), 'https://'],
    // Cloudflare risolve `.` e `..` prima di usare la destinazione: resterebbe `/:splat`
    ['/vai/**', to('/it/../**', 301), '".."'],
    ['/vai/**', to('/./**', 301), '".."'],
  ])(
    'rifiuta %j → %j: la destinazione non è fissa o non è un indirizzo (%s)',
    (from, rule, reason) => {
      expect(() => mergeRedirects('', { [from]: rule })).toThrow(reason)
    },
  )

  // In `yarn dev` il redirect farebbe una cosa, sul sito pubblicato un'altra: per routeRules `*` è una
  // parte sola dell'indirizzo e `:id` nella destinazione resta scritto così, per Cloudflare no
  it.each([
    ['/a/*/b', to('/it', 301), '"/**"'],
    ['/sezione/*', to('/it', 301), '"/**"'],
    ['/m/**/x', to('/it', 301), '"/**"'],
    ['/a**', to('/it', 301), '"/**"'],
    ['/wiki/Categoria:Vini', to('/it', 301), '":"'],
    ['/a', to('/it/**', 301), "anche l'indirizzo di partenza"],
    ['/p/:id', to('/it/prodotti/:id', 301), 'non sostituisce ":id"'],
    ['/vecchio/**', to('/it/nuovo/:splat', 301), 'non sostituisce ":splat"'],
  ])(
    'rifiuta %j → %j: routeRules e Cloudflare lo leggono in due modi (%s)',
    (from, rule, reason) => {
      expect(() => mergeRedirects('', { [from]: rule })).toThrow(reason)
    },
  )

  it('accetta in routeRules una parte con un nome, se la destinazione è fissa', () => {
    expect(mergeRedirects('', { '/p/:id': to('/it/prodotti', 301) })).toBe(
      '/p/:id/ /it/prodotti 301\n/p/:id /it/prodotti 301\n',
    )
  })

  // Le righe di `public/_redirects` arrivano a Cloudflare così come sono: valgono le stesse regole
  it.each([
    ['/old/* /:splat 301', 'fuori dal sito'],
    ['/p/:nome /:nome 301', 'fuori dal sito'],
    ['/vai/* https://:splat 301', 'dominio'],
    ['/vai/:dove https://:dove/ 302', 'dominio'],
    ['/shop/* https://shop.example:splat 301', 'dominio'],
    ['/a https://sito.example@altro.example/ 301', 'dominio'],
    ['/a //altro.example/x 301', 'fuori dal sito'],
    ['/a /\\altro.example 301', 'barra rovesciata'],
    ['/a https:\\\\altro.example 301', 'barra rovesciata'],
    ['/a http://altro.example/ 301', 'https://'],
    ['/a javascript:alert(1)', 'https://'],
    ['/a it/pagina 301', 'https://'],
    // `/it/../:splat` per Cloudflare è `/:splat`: `/old//altro.example` porterebbe a `//altro.example`
    ['/old/* /it/../:splat 301', '".."'],
    ['/old/* /./:splat 301', '".."'],
    ['/old/* /it/%2e%2E/:splat 301', '".."'],
    ['/old/* /it/.%2e/:splat 301', '".."'],
    ['/old/* https://shop.example/a/../:splat 301', '".."'],
    // La regola varrebbe per `/b`, non per l'indirizzo scritto
    ['/a/../b /it 301', '".."'],
    // Cloudflare salta una riga che non capisce e avvisa soltanto: il redirect non esisterebbe
    ['/a /it 404', 'stato 404'],
    ['/a /it permanent', 'stato permanent'],
    ['/a', 'destinazione'],
    ['/a /it 301 extra', 'troppe parti'],
    ['a /it 301', 'deve iniziare con "/"'],
    ['https://sito.example/a /it 301', 'deve iniziare con "/"'],
    ['/a\u0000 /it 301', 'caratteri di controllo'],
    // Cloudflare guarda solo il percorso: la regola varrebbe per `/cerca` con qualsiasi parametro
    ['/cerca?q=vino /it 301', 'solo il percorso'],
    ['/pagina#parte /it 301', 'solo il percorso'],
    // Scartate senza nemmeno un avviso
    ['/a/*/b/* /it/:splat 301', 'due volte'],
    ['/p/:id/:id /it/p/:id 301', 'due volte'],
    ['/a/*/:splat /it 301', 'due volte'],
    // Resterebbero scritte così nell'indirizzo di arrivo
    ['/a /it/:splat 301', 'non definisce'],
    ['/p/:id /it/p/:nome 301', 'non definisce'],
    ['/blog/* /it/notizie/* 301', '":splat"'],
    // Saltate con un avviso
    ['/a https://altro.example/pagina 200', 'stato 200'],
    ['/blog/* /it/index.html 301', '/index'],
    ['/blog/ /it/index 301', '/index'],
  ])('rifiuta la riga scritta a mano %j (%s)', (line, reason) => {
    expect(() => mergeRedirects(`/prima /it 301\n${line}\n`, {})).toThrow(reason)
    expect(() => mergeRedirects(`${line}\r\n`, {})).toThrow(`riga ${JSON.stringify(line)}`)
  })

  it('accetta le forme che restano nel sito o vanno a un dominio scritto per intero', () => {
    const lines = [
      '# vecchio sito',
      '/chi-siamo.html /it/chi-siamo 301',
      '/senza-stato /it',
      '/home / 301',
      '/cerca /it?da=vecchio#risultati 302',
      '/stessa-pagina /it 200',
      '/altro-303 /it 303',
      '/altro-307 /it 307',
      '/altro-308 /it 308',
      '/prenota https://prenotazioni.example/cliente?lang=it 302',
      '/blog/* /it/notizie/:splat 301',
      '/p/:nome /it/prodotti/:nome 302',
      '/shop/* https://shop.example:8443/:splat 301',
    ]
    expect(mergeRedirects(`${lines.join('\n')}\n`, {})).toBe(`${lines.join('\n')}\n`)
    const rules = { '/shop/**': to('https://shop.example/**', 301), '/x': to('/', 302) }
    expect(mergeRedirects('', rules)).toBe(
      '/shop https://shop.example 301\n/shop/ https://shop.example 301\n/x / 302\n/x/ / 302\n/shop/* https://shop.example/:splat 301\n',
    )
  })

  it('conserva le righe scritte dal progetto, che hanno la precedenza', () => {
    const current =
      '/chi-siamo.html /it/chi-siamo 301\n/sitemap.xml /altra.xml 301\n/old/* /it 302\n'
    expect(mergeRedirects(current, { '/sitemap.xml': to('/x.xml'), '/a': to('/it') })).toBe(
      '/chi-siamo.html /it/chi-siamo 301\n/sitemap.xml /altra.xml 301\n/a /it 307\n/a/ /it 307\n/old/* /it 302\n',
    )
  })

  it('una regola scritta per la sezione vince su quella che comprende anche le sue pagine', () => {
    const rules = { '/old/**': to('/it/**', 301), '/old': to('/it/storia', 301) }
    const lines = '/old /it/storia 301\n/old/ /it/storia 301\n/old/* /it/:splat 301\n'
    expect(mergeRedirects('', rules)).toBe(lines)
    expect(mergeRedirects('', Object.fromEntries(Object.entries(rules).reverse()))).toBe(lines)
  })

  // Per routeRules `/chi-siamo/` e `/chi-siamo` sono lo stesso indirizzo, per Cloudflare due: senza la
  // seconda riga i vecchi indirizzi di un sito che li scriveva con la barra finale darebbero 404
  it.each(['/chi-siamo', '/chi-siamo/'])('%s vale con e senza la barra finale', (from) => {
    expect(mergeRedirects('', { [from]: to('/it/chi-siamo', 301) })).toBe(
      '/chi-siamo /it/chi-siamo 301\n/chi-siamo/ /it/chi-siamo 301\n',
    )
  })

  it('un indirizzo con un’estensione, o "/", non ha una seconda forma', () => {
    const rules = { '/chi-siamo.html': to('/it', 301), '/': to('/it', 302) }
    expect(mergeRedirects('', rules)).toBe('/chi-siamo.html /it 301\n/ /it 302\n')
  })

  it('la riga del progetto vale anche per la sola forma con la barra finale', () => {
    expect(mergeRedirects('/a/ /it/altro 301\n', { '/a': to('/it', 301) })).toBe(
      '/a/ /it/altro 301\n/a /it 301\n',
    )
  })

  // Cloudflare usa la prima riga che corrisponde, routeRules la regola più precisa
  it('tra le sezioni di routeRules mette prima la più precisa, in qualunque ordine siano scritte', () => {
    const rules = {
      '/blog/**': to('/it/notizie/**', 301),
      '/blog/2020/estate/**': to('/it/estate/**', 301),
      '/blog/2020/**': to('/it/archivio/**', 301),
    }
    expect(
      mergeRedirects('', rules)
        .split('\n')
        .filter((line) => line.includes('*')),
    ).toEqual([
      '/blog/2020/estate/* /it/estate/:splat 301',
      '/blog/2020/* /it/archivio/:splat 301',
      '/blog/* /it/notizie/:splat 301',
    ])
  })

  it('le righe con `*` di public/_redirects restano nel loro ordine, prima di quelle di routeRules', () => {
    const own = '/blog/* /it/notizie/:splat 301\n/blog/2020/vecchi/* /it/vecchi/:splat 301\n'
    const rules = { '/blog/2020/**': to('/it/archivio/**', 301) }
    expect(
      mergeRedirects(own, rules)
        .split('\n')
        .filter((line) => line.includes('*')),
    ).toEqual([
      '/blog/* /it/notizie/:splat 301',
      '/blog/2020/vecchi/* /it/vecchi/:splat 301',
      '/blog/2020/* /it/archivio/:splat 301',
    ])
  })

  // Cloudflare esegue i redirect prima di cercare il file: il browser girerebbe in tondo
  it.each([
    '/stessa /stessa 301',
    '/blog/* /blog/archivio/:splat 301',
    '/* /it/:splat 301',
    '/a/* /a/ 302',
    '/p/:id /p/:id-nuovo',
  ])('rifiuta %j: porta a un indirizzo che la stessa riga manda altrove', (line) => {
    expect(() => mergeRedirects(`${line}\n`, {})).toThrow('in tondo')
  })

  it.each([
    ['/blog/**', to('/blog/archivio/**', 301)],
    ['/**', to('/it/**', 301)],
    // La riga per `/a/` porterebbe a `/a/`
    ['/a', to('/a/', 301)],
  ])('rifiuta %j → %j: porta a un indirizzo che la stessa regola manda altrove', (from, rule) => {
    expect(() => mergeRedirects('', { [from]: rule })).toThrow('in tondo')
  })

  it('accetta una destinazione vicina, che la stessa riga non manda altrove', () => {
    const lines = [
      '/blog/* /blog 301',
      '/a/ /a 301',
      // Con lo stato 200 Cloudflare mostra la pagina e si ferma lì
      '/riscritta/* /riscritta/pagina 200',
      '/shop/* https://shop.example/shop/:splat 301',
    ]
    expect(mergeRedirects(`${lines.join('\n')}\n`, {})).toBe(
      ['/a/ /a 301', ...lines.filter((line) => line.includes('*'))].join('\n') + '\n',
    )
  })

  it('rifiuta due righe per lo stesso indirizzo: Cloudflare userebbe solo la prima', () => {
    expect(() => mergeRedirects('/a /it 301\n/b /it 301\n/a /en 301\n', {})).toThrow(
      'riga "/a /en 301": "/a" è già in un\'altra riga',
    )
  })

  it('rifiuta una riga più lunga di 2000 caratteri, che Cloudflare salterebbe', () => {
    const line = (length: number) => `/a /it/${'x'.repeat(length - '/a /it/ 301'.length)} 301\n`
    expect(mergeRedirects(line(2000), {})).toBe(line(2000))
    expect(() => mergeRedirects(line(2001), {})).toThrow('2000 caratteri')
    expect(() => mergeRedirects('', { '/a': to(`/it/${'x'.repeat(2000)}`, 301) })).toThrow(
      '2000 caratteri',
    )
  })

  it('dice quali stati sono ammessi', () => {
    expect(() => mergeRedirects('/a /it 404\n', {})).toThrow('200, 301, 302, 303, 307, 308')
    expect(() => mergeRedirects('', { '/a': to('/it', 200) })).toThrow('301, 302, 303, 307, 308')
  })

  // Oltre questi numeri Cloudflare salta le righe, con un solo avviso
  describe('limiti di Cloudflare', () => {
    const fixed = (count: number) =>
      Array.from({ length: count }, (_, index) => `/vecchia-${index} /it 301\n`).join('')
    const variable = (count: number) =>
      Array.from({ length: count }, (_, index) => `/sezione-${index}/* /it 301\n`).join('')

    it('2000 righe per un indirizzo solo e 100 con una parte variabile sono ammesse', () => {
      const lines = fixed(2000) + variable(100)
      expect(mergeRedirects(lines, {})).toBe(lines)
    })

    it('una riga in più ferma il build', () => {
      expect(() => mergeRedirects(fixed(2001), {})).toThrow('2001 righe')
      expect(() => mergeRedirects(variable(101), {})).toThrow('101 righe')
    })

    it('contano anche le righe che il build aggiunge per routeRules', () => {
      // Due righe: con e senza la barra finale
      expect(() => mergeRedirects(fixed(1999), { '/a': to('/it', 301) })).toThrow('2001 righe')
      expect(() => mergeRedirects(variable(100), { '/a/**': to('/it', 301) })).toThrow('101 righe')
    })

    it('una parte variabile è ciò che Cloudflare legge come tale, anche in mezzo a un indirizzo', () => {
      const lines = Array.from(
        { length: 101 },
        (_, index) => `/wiki-${index}/Categoria:Vini /it 301\n`,
      )
      expect(() => mergeRedirects(lines.join(''), {})).toThrow('101 righe')
    })
  })

  it('senza redirect non crea il file', () => {
    expect(mergeRedirects('', { '/it': {} })).toBe('')
  })
})

describe('pagina 404', () => {
  it('un file per lingua', () => expect(notFoundFile('en')).toBe('/en/404.html'))

  it.each([
    ['/it', 'it'],
    ['/en/404.html', 'en'],
    ['/en/manca/questa', 'en'],
    ['/404.html', null],
    ['/italia', null],
    ['/fr/pagina', null],
    ['/', null],
  ])('lingua di %s: %s', (path, locale) => {
    expect(localeInPath(path, ['it', 'en'])).toBe(locale)
  })
})
