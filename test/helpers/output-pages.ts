/** Lettura delle pagine compilate in .output/public, per i test sull'output. */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { site } from '../../site/site.ts'

export const PUBLIC_DIR = '.output/public'
export const ORIGIN = `https://${site.domain}`

export const readOutput = (file: string) => readFileSync(join(PUBLIC_DIR, file), 'utf8')

/** File pubblicati, tranne quelli che Cloudflare legge senza servirli. */
export const outputFiles = () =>
  readdirSync(PUBLIC_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(PUBLIC_DIR.length + 1))
    .filter((file) => !['_headers', '_redirects'].includes(file))

/** Indirizzo a cui Cloudflare serve un file (`html_handling: drop-trailing-slash`). */
export const servedPath = (file: string) =>
  `/${file.replace(/(?:^|\/)index\.html$/, '').replace(/\.html$/, '')}`

/** Pagine di errore: file, ma non pagine del sito. */
export const NOT_FOUND_FILES = ['404.html', ...site.locales.map((locale) => `${locale}/404.html`)]

/** Tutte le pagine del sito: ogni HTML tranne "/" (che porta alla lingua) e i 404. */
export const sitePages = () =>
  outputFiles()
    .filter((file) => file.endsWith('.html') && file !== 'index.html')
    .filter((file) => !NOT_FOUND_FILES.includes(file))
    .map((file) => ({ path: servedPath(file), html: readOutput(file) }))

const attribute = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]

/** `<link rel="…">` di una pagina. */
export const linksOf = (html: string, rel: string) =>
  [...html.matchAll(/<link\s[^>]*>/g)]
    .map(([tag]) => tag)
    .filter((tag) => attribute(tag, 'rel') === rel)
    .map((tag) => ({ href: attribute(tag, 'href'), hreflang: attribute(tag, 'hreflang') }))

/** Voci delle sitemap, seguendo quella indicata in robots.txt. */
export function sitemapEntries() {
  const start = /Sitemap: (\S+)/.exec(readOutput('robots.txt'))![1]!
  const read = (url: string) => readOutput(new URL(url).pathname.slice(1))
  const locations = (xml: string) =>
    [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url!)
  const first = read(start)
  const maps = first.includes('<sitemapindex') ? locations(first).map(read) : [first]
  return maps.flatMap((xml) =>
    [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, entry = '']) => ({
      url: locations(entry)[0]!,
      alternates: [...entry.matchAll(/<xhtml:link\s[^>]*>/g)].map(([tag]) => ({
        href: attribute(tag, 'href'),
        hreflang: attribute(tag, 'hreflang'),
      })),
    })),
  )
}
