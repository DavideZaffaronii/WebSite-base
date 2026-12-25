/** Pagine statiche: complete, nelle due lingue, con indirizzi coerenti e script autorizzati. */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { site } from '../../site/site.ts'
import {
  NOT_FOUND_FILES,
  ORIGIN,
  linksOf,
  outputFiles,
  readOutput,
  servedPath,
  sitePages,
  sitemapEntries,
} from '../helpers/output-pages.ts'

const pages = sitePages()
const paths = pages.map(({ path }) => path).sort()
const alternates = (html: string) =>
  Object.fromEntries(linksOf(html, 'alternate').map(({ hreflang, href }) => [hreflang, href]))

describe('pagine', () => {
  it('ci sono almeno homepage e contatti, in ogni lingua', () => {
    expect(paths).toEqual(expect.arrayContaining(['/it', '/en', '/it/contatti', '/en/contact']))
  })

  it.each(pages)(
    '$path: esiste in ogni lingua e le versioni si indicano a vicenda',
    ({ path, html }) => {
      const versions = alternates(html)
      for (const locale of site.locales) {
        const url = versions[locale]
        expect(url, `manca hreflang="${locale}"`).toBeDefined()
        expect(url).toMatch(new RegExp(`^${ORIGIN}/${locale}(?:/|$)`))
        const other = pages.find((page) => ORIGIN + page.path === url)
        expect(other, `${url} non è stata creata`).toBeDefined()
        expect(alternates(other!.html)).toEqual(versions)
      }
      // La pagina è tra le proprie versioni, e x-default è quella nella lingua principale
      expect(Object.values(versions)).toContain(ORIGIN + path)
      expect(versions['x-default']).toBe(versions[site.defaultLocale])
    },
  )

  it.each(pages)('$path: canonical, lingua, titolo e descrizione', ({ path, html }) => {
    expect(linksOf(html, 'canonical').map(({ href }) => href)).toEqual([ORIGIN + path])
    expect(/<html[^>]*\slang="([a-z]+)/.exec(html)?.[1]).toBe(path.split('/')[1])
    expect(html).toMatch(/<title>[^<]+<\/title>/)
    expect(html).toMatch(/<meta name="description" content="[^"]+"/)
    expect(html).not.toMatch(/<meta name="robots" content="[^"]*noindex/)
  })

  // Con il nome di un componente sbagliato il build riesce lo stesso, ma la pagina esce vuota
  it.each(pages)('$path: un solo titolo principale, con del testo', ({ html }) => {
    const headings = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map(([, text = '']) =>
      text.replace(/<[^>]*>/g, '').trim(),
    )
    expect(headings).toEqual([expect.stringMatching(/\S/)])
  })
})

it('ogni pagina di una lingua ha un titolo diverso', () => {
  for (const locale of site.locales) {
    const titles = pages
      .filter(({ path }) => path.split('/')[1] === locale)
      .map(({ html }) => /<title>([^<]+)/.exec(html)![1])
    expect(titles).toEqual([...new Set(titles)])
  }
})

describe('sitemap', () => {
  const entries = sitemapEntries()

  it('elenca tutte le pagine e nient’altro: né i 404 né "/"', () => {
    expect(entries.map(({ url }) => url).sort()).toEqual(paths.map((path) => ORIGIN + path))
  })

  it.each(entries)('$url: stesse versioni indicate nella pagina', ({ url, alternates: listed }) => {
    const versions = alternates(pages.find(({ path }) => ORIGIN + path === url)!.html)
    for (const { hreflang, href } of listed) expect(versions[hreflang!], hreflang).toBe(href)
  })

  // Di una pagina con un parametro (`news/[slug].vue`) il modulo della sitemap non conosce la traduzione
  // dell'indirizzo, e la elenca da sola. Ai motori di ricerca basta ciò che dichiara la pagina
  it.each(['/it', '/en', '/it/contatti', '/en/contact'])('%s: con tutte le versioni', (path) => {
    const { alternates: listed } = entries.find(({ url }) => url === ORIGIN + path)!
    expect(listed.map(({ hreflang }) => hreflang)).toContain('x-default')
    expect(new Set(listed.map(({ href }) => href)).size).toBe(site.locales.length)
  })
})

describe('redirect', () => {
  // Cloudflare esegue il redirect senza guardare il file: resterebbe tra le pagine, vuoto e mai servito
  it('nessun file ha l’indirizzo di un redirect', () => {
    const sources = readOutput('_redirects')
      .split('\n')
      .map((line) => line.trim().split(/\s+/)[0]!)
      .filter((source) => source.startsWith('/'))
    expect(sources).toContain('/sitemap.xml')
    const served = outputFiles().flatMap((file) => [`/${file}`, servedPath(file)])
    expect(served.filter((path) => sources.includes(path))).toEqual([])
  })
})

describe('404', () => {
  /** Il testo può essere cambiato dal progetto: `project.json` vince su `base.json`. */
  const titleIn = (locale: string) =>
    ['project', 'base']
      .map((file) => JSON.parse(readFileSync(`i18n/locales/${locale}/${file}.json`, 'utf8')))
      .find((messages) => messages.error?.notFoundTitle).error.notFoundTitle as string
  const titleOf = (file: string) => /<title>([^<]*)<\/title>/.exec(readOutput(file))?.[1]

  it('il titolo è nella lingua dell’indirizzo, oppure in tutte', () => {
    for (const locale of site.locales) expect(titleOf(`${locale}/404.html`)).toBe(titleIn(locale))
    expect(titleOf('404.html')).toBe(site.locales.map(titleIn).join(' · '))
  })

  it.each(NOT_FOUND_FILES)('%s: non indicizzabile e senza canonical o hreflang', (file) => {
    const html = readOutput(file)
    expect(html).toMatch(/<meta name="robots" content="noindex/)
    expect(linksOf(html, 'canonical')).toEqual([])
    expect(linksOf(html, 'alternate')).toEqual([])
  })

  it.each(NOT_FOUND_FILES)('%s: non contiene l’indirizzo con cui è stato creato', (file) => {
    // Nuxt ricaricherebbe la pagina, perché l'indirizzo vero è un altro
    const payload = /<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(
      readOutput(file),
    )
    expect(payload?.[1]).toBeDefined()
    expect(JSON.parse(payload![1]!)).not.toContain(`/${file}`)
  })

  // Chi usa un lettore di schermo sente ogni testo con la pronuncia giusta
  it('ogni testo dichiara la sua lingua, e la pagina quella dell’indirizzo o la principale', () => {
    const languages = (file: string) => ({
      page: /<html[^>]*\slang="([a-z]+)/.exec(readOutput(file))?.[1],
      texts: [...readOutput(file).matchAll(/<div lang="([a-z]+)/g)].map(([, code]) => code),
    })
    for (const locale of site.locales) {
      expect(languages(`${locale}/404.html`)).toEqual({ page: locale, texts: [locale] })
    }
    expect(languages('404.html')).toEqual({ page: site.defaultLocale, texts: [...site.locales] })
  })

  it('nessun link delle pagine porta a un 404', () => {
    for (const file of NOT_FOUND_FILES) {
      for (const { path, html } of pages) {
        expect(html, path).not.toContain(`"${servedPath(file)}"`)
        expect(html, path).not.toContain(`"/${file}"`)
      }
    }
  })
})

describe('build', () => {
  // test/helpers/spy-worker.ts: sostituisce il Worker solo nei test
  it('la spia dei test non ne fa parte', () => {
    const files = readdirSync('.output', { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
    expect(files.length).toBeGreaterThan(10)
    for (const file of files) expect(readFileSync(file, 'utf8'), file).not.toContain('x-spy-worker')
  })
})

describe('CSP dei file statici', () => {
  it('autorizza ogni script inline di ogni pagina, 404 compresi', () => {
    const [, policy = ''] = /^ {2}Content-Security-Policy: (.+)$/m.exec(readOutput('_headers'))!
    const scripts = outputFiles()
      .filter((file) => file.endsWith('.html'))
      .flatMap((file) =>
        [...readOutput(file).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
          .filter(
            ([, tag = '']) => !/\ssrc=/.test(tag) && !/type="application\/(?:ld\+)?json"/.test(tag),
          )
          .map(([, , code = '']) => ({ file, code })),
      )
    expect(new Set(scripts.map(({ file }) => file)).size).toBeGreaterThan(NOT_FOUND_FILES.length)
    for (const { file, code } of scripts) {
      const hash = createHash('sha256').update(code).digest('base64')
      expect(policy, file).toContain(`'sha256-${hash}'`)
    }
  })
})
