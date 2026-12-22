/**
 * Lingue alternative dichiarate ai motori di ricerca: ogni versione di una pagina elenca sé stessa e
 * le altre, e tutte dicono la stessa cosa, `x-default` compreso. Se due pagine non si indicano a
 * vicenda, Google ignora quei tag.
 */
import type { APIRequestContext } from '@playwright/test'
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import { site } from '../../../site/site.ts'
import { expect, test } from '../support/fixtures.ts'

/** `hreflang` → percorso. Il dominio è quello di produzione anche in locale: conta il percorso */
type Alternates = Record<string, string>

const attribute = (tag: string, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1]
const pathOf = (url: string | undefined) => new URL(url ?? 'mancante:').pathname

function readHead(html: string): { canonical: string[]; alternates: Alternates } {
  const links = html.match(/<link\b[^>]*>/g) ?? []
  const withRel = (rel: string) => links.filter((tag) => attribute(tag, 'rel') === rel)
  return {
    canonical: withRel('canonical').map((tag) => pathOf(attribute(tag, 'href'))),
    alternates: Object.fromEntries(
      withRel('alternate').map((tag) => [
        attribute(tag, 'hreflang'),
        pathOf(attribute(tag, 'href')),
      ]),
    ),
  }
}

/** Alternative dichiarate nella sitemap per ogni pagina, con le stesse regole delle pagine. */
async function readSitemapAlternates(
  request: APIRequestContext,
  origin: string,
): Promise<Record<string, Alternates>> {
  // Come readSitemaps (support/sitemap.ts), ma per il Worker indicato e con le alternative
  const robots = await (await request.get(`${origin}/robots.txt`)).text()
  const index = new URL(/Sitemap: (\S+)/.exec(robots)![1]!).pathname
  const maps = [...(await (await request.get(origin + index)).text()).matchAll(/<loc>([^<]+)</g)]
  const entries: Record<string, Alternates> = {}
  for (const [, map] of maps) {
    const content = await (await request.get(origin + pathOf(map))).text()
    for (const [, entry] of content.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
      const links = entry!.match(/<xhtml:link\b[^>]*>/g) ?? []
      entries[pathOf(/<loc>([^<]+)</.exec(entry!)?.[1])] = Object.fromEntries(
        links.map((tag) => [attribute(tag, 'hreflang'), pathOf(attribute(tag, 'href'))]),
      )
    }
  }
  return entries
}

const { defaultLocale } = site
const instances = [
  ['build normale', localUrl(ports.main), site.rootPage],
  // test/fixtures/site-variant: sempre con la pagina "/" statica
  ['build alternativo', localUrl(ports.variant), 'static'],
] as const
const pages = [
  ['home', ['/it', '/en']],
  ['pagina interna', ['/it/contatti', '/en/contact']],
] as const

for (const [label, origin, rootPage] of instances) {
  test.describe(`${label}, "/" ${rootPage === 'static' ? 'statica' : 'servita dal Worker'}`, () => {
    for (const [name, versions] of pages) {
      test(`${name}: le versioni si indicano a vicenda e dichiarano lo stesso x-default`, async ({
        request,
      }) => {
        const sitemap = await readSitemapAlternates(request, origin)
        const heads = await Promise.all(
          versions.map(async (path) => readHead(await (await request.get(origin + path)).text())),
        )
        const [first] = heads
        for (const [index, path] of versions.entries()) {
          const { canonical, alternates } = heads[index]!
          expect(canonical, path).toEqual([path])
          // Tutte le versioni dichiarano le stesse alternative…
          expect(alternates, path).toEqual(first!.alternates)
          // …che comprendono la pagina stessa: così ogni link è ricambiato
          expect(Object.values(alternates), path).toContain(path)
          // La sitemap dice lo stesso, per ogni lingua che elenca
          expect(sitemap[path], path).toBeDefined()
          expect(alternates, path).toMatchObject(sitemap[path]!)
          expect(sitemap[path]!['x-default'], path).toBe(alternates['x-default'])
        }
        // x-default è una delle versioni, quella nella lingua di default: anche lei ricambia
        expect(first!.alternates['x-default']).toBe(
          versions.find((path) => path.startsWith(`/${defaultLocale}`)),
        )
      })
    }

    test('"/" non è una versione della home: non dichiara nulla di diverso', async ({
      request,
    }) => {
      const response = await request.get(`${origin}/`, { maxRedirects: 0 })
      const home = readHead(await (await request.get(`${origin}/${defaultLocale}`)).text())
      expect(Object.values(home.alternates)).not.toContain('/')
      if (rootPage === 'worker') {
        // Un redirect non ha tag: nessuna pagina deve indicarlo come alternativa
        expect(response.status()).toBe(302)
        expect(site.locales.map((locale) => `/${locale}`)).toContain(response.headers().location)
        return
      }
      expect(response.status()).toBe(200)
      const root = readHead(await response.text())
      expect(root.canonical).toEqual([`/${defaultLocale}`])
      expect(root.alternates['x-default']).toBe(home.alternates['x-default'])
      expect(home.alternates).toMatchObject(root.alternates)
    })
  })
}
