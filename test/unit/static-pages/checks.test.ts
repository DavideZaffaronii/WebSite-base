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
      '/vecchio /it/nuovo 301\n/sitemap.xml /sitemap_index.xml 307\n/vecchio/* /it/nuovo/:splat 301\n',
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

  it('conserva le righe scritte dal progetto, che hanno la precedenza', () => {
    const current =
      '/chi-siamo.html /it/chi-siamo 301\n/sitemap.xml /altra.xml 301\n/old/* /it 302\n'
    expect(mergeRedirects(current, { '/sitemap.xml': to('/x.xml'), '/a': to('/it') })).toBe(
      '/chi-siamo.html /it/chi-siamo 301\n/sitemap.xml /altra.xml 301\n/a /it 307\n/old/* /it 302\n',
    )
  })

  it('una regola scritta per la sezione vince su quella che comprende anche le sue pagine', () => {
    const rules = { '/old/**': to('/it/**', 301), '/old': to('/it/storia', 301) }
    expect(mergeRedirects('', rules)).toBe('/old /it/storia 301\n/old/* /it/:splat 301\n')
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
