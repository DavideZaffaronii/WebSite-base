import { describe, expect, it, vi } from 'vitest'
import { WORKERS_DEV_ORIGIN, mergeHeadersFile } from '../../../modules/worker/headers-file.ts'
import { assertDurableExports, withoutSwrShorthand } from '../../../modules/worker/index.ts'
import { renderRootPage, renderRootScript } from '../../../modules/worker/root-page.ts'
import { findDurableClasses } from '../../../scripts/lib/durable-classes.ts'

describe('_headers', () => {
  const headers = { 'X-Content-Type-Options': 'nosniff' }

  it('aggiunge le intestazioni senza togliere le regole di Nitro', () => {
    const content = mergeHeadersFile('/_nuxt/*\n  cache-control: public\n', {
      headers,
      noindexOrigins: [WORKERS_DEV_ORIGIN],
    })
    expect(content).toContain('/_nuxt/*\n  cache-control: public')
    expect(content).toContain('/*\n  X-Content-Type-Options: nosniff')
    expect(content).toContain('https://:worker.:account.workers.dev/*\n  X-Robots-Tag: noindex')
  })

  it('dal generale allo specifico: chi viene dopo sostituisce, non aggiunge', () => {
    const current = [
      '/_nuxt/builds/meta/*\n  cache-control: a',
      '/_nuxt/builds/*\n  Cache-Control: b',
      '/altro\n  cache-control: d',
      '/\n  X-Content-Type-Options: altro',
      '/it/conferma\n  x-content-type-options: altro\n  X-Robots-Tag: noindex',
      '/_nuxt/*\n  cache-control: c',
    ].join('\n')
    const content = mergeHeadersFile(current, { headers, noindexOrigins: [] })
    expect(content.trim().split('\n\n')).toEqual([
      '/*\n  X-Content-Type-Options: nosniff',
      '/\n  ! x-content-type-options\n  X-Content-Type-Options: altro',
      '/altro\n  cache-control: d',
      '/_nuxt/*\n  cache-control: c',
      '/it/conferma\n  ! x-content-type-options\n  x-content-type-options: altro\n  X-Robots-Tag: noindex',
      '/_nuxt/builds/*\n  ! cache-control\n  Cache-Control: b',
      '/_nuxt/builds/meta/*\n  ! cache-control\n  cache-control: a',
    ])
  })

  it('si ferma se supera i limiti di Cloudflare', () => {
    const long = { 'Content-Security-Policy': 'x'.repeat(2000) }
    expect(() => mergeHeadersFile('', { headers: long, noindexOrigins: [] })).toThrow(/2000/)
    const many = Array.from({ length: 100 }, (_, index) => `/p${index}\n  X-A: 1`).join('\n')
    expect(() => mergeHeadersFile(many, { headers, noindexOrigins: [] })).toThrow(/101 regole/)
  })
})

describe('riga della CSP troppo lunga', () => {
  const hashes = (count: number) =>
    Array.from({ length: count }, (_, i) => `'sha256-${String(i).padStart(43, 'a')}='`)
  const domains = (count: number) => Array.from({ length: count }, (_, i) => `https://sito-${i}.it`)
  const messageOf = (...sources: string[]) => {
    const csp = `default-src 'self'; script-src 'self' ${sources.join(' ')}; img-src 'self'`
    try {
      mergeHeadersFile('', { headers: { 'Content-Security-Policy': csp }, noindexOrigins: [] })
    } catch (error) {
      return (error as Error).message
    }
    return ''
  }

  it('nomina i domini e gli script inline, con quanto pesano, e consiglia sul più pesante', () => {
    // Ogni voce conta anche lo spazio che la precede
    const byHashes = messageOf(...hashes(40), ...domains(2))
    expect(byHashes).toContain('hash di script inline: 40, 2160 caratteri')
    expect(byHashes).toContain('domini: 2, 36 caratteri')
    expect(byHashes).toMatch(/Pesano di più gli hash[^]*useHead/)
    expect(byHashes).not.toContain('Pesano di più i domini')

    const byDomains = messageOf(...hashes(2), ...domains(100))
    expect(byDomains).toContain('hash di script inline: 2, 108 caratteri')
    expect(byDomains).toContain('domini: 100, 1890 caratteri')
    expect(byDomains).toMatch(/Pesano di più i domini[^]*site\/security\.ts/)
    expect(byDomains).not.toContain('Pesano di più gli hash')
  })

  it('per un’altra intestazione non parla di CSP', () => {
    const headers = { 'Permissions-Policy': 'x'.repeat(2000) }
    const merge = () => mergeHeadersFile('', { headers, noindexOrigins: [] })
    expect(merge).toThrow(/Permissions-Policy/)
    expect(merge).not.toThrow(/CSP|domini/)
  })
})

describe('routeRules', () => {
  it('toglie `swr` solo quando Nitro l’ha già tradotto in `cache`', () => {
    const cache = { swr: true, maxAge: 60 }
    expect(
      withoutSwrShorthand<{ cache?: unknown; swr?: unknown; ssr?: boolean }>({
        '/it/prezzi': { swr: 60, cache, ssr: true },
        '/it/listino': { swr: false, cache: false },
        '/it/altro': { swr: 60 },
        '/it/contatti': { cache },
      }),
    ).toEqual({
      '/it/prezzi': { cache, ssr: true },
      '/it/listino': { cache: false },
      '/it/altro': { swr: 60 },
      '/it/contatti': { cache },
    })
  })
})

describe('classi Durable Object', () => {
  const chunk = (exports: string[]) => ({
    'index.mjs': { type: 'chunk', isEntry: true, exports },
    'altro.mjs': { type: 'chunk', isEntry: false, exports: ['Limiter'] },
  })

  it('trova quelle in server/durable/', () => {
    expect(findDurableClasses('.').map(({ className }) => className)).toContain('Limiter')
  })

  it('ferma il build se il punto d’ingresso non le esporta', () => {
    const { generateBundle } = assertDurableExports(['Limiter'])
    expect(() => generateBundle({}, chunk(['default', 'Limiter']))).not.toThrow()
    expect(() => generateBundle({}, chunk(['default']))).toThrow(/Limiter/)
    expect(() => generateBundle({}, {})).toThrow(/Limiter/)
  })
})

describe('pagina "/" statica', () => {
  const options = {
    domain: 'www.sito.example',
    projectName: 'Rossi & <Figli>',
    locales: ['it', 'en'] as const,
    defaultLocale: 'it' as const,
  }

  it('non ha script inline e senza JavaScript va alla lingua di default', () => {
    const html = renderRootPage(options)
    expect(html).not.toMatch(/<script(?![^>]*src=)/)
    expect(html).toContain('<noscript><meta http-equiv="refresh" content="0; url=/it"></noscript>')
    expect(html).toContain('Rossi &#38; &#60;Figli&#62;')
    expect(html).toContain('hreflang="en" href="https://www.sito.example/en"')
  })

  it('per i motori di ricerca è un doppione della home nella lingua di default', () => {
    const links = [
      ...renderRootPage(options).matchAll(
        /<link rel="(\w+)"(?: hreflang="([\w-]+)")? href="([^"]+)">/g,
      ),
    ]
    expect(links.map(([, rel, hreflang, href]) => [hreflang ?? rel, href])).toEqual([
      ['canonical', 'https://www.sito.example/it'],
      ['it', 'https://www.sito.example/it'],
      ['en', 'https://www.sito.example/en'],
      // Lo stesso valore dichiarato da /it, /en e dalla sitemap: "/" non è una versione della pagina
      ['x-default', 'https://www.sito.example/it'],
    ])
  })

  function visit({ cookie = '', languages = ['de-DE'], search = '', hash = '' }) {
    const document = { cookie }
    const replace = vi.fn()
    const run = new Function('document', 'navigator', 'location', renderRootScript(options))
    run(document, { languages }, { search, hash, replace })
    return { target: replace.mock.calls[0]?.[0], cookie: document.cookie }
  }

  it('al primo accesso usa la lingua del browser e la ricorda', () => {
    const { target, cookie } = visit({ languages: ['de-DE', 'en-GB', 'it'], search: '?a=1' })
    expect(target).toBe('/en?a=1')
    expect(cookie).toBe('i18n_locale=en; Path=/; Max-Age=31536000; SameSite=Lax; Secure')
  })

  it('poi vale la scelta ricordata', () => {
    const { target, cookie } = visit({ cookie: 'a=b; i18n_locale=it', languages: ['en-US'] })
    expect(target).toBe('/it')
    expect(cookie).toBe('a=b; i18n_locale=it')
  })

  it('ignora valori non previsti: niente redirect aperti', () => {
    expect(visit({}).target).toBe('/it')
    expect(visit({ cookie: 'i18n_locale=//evil.example' }).target).toBe('/it')
  })
})
