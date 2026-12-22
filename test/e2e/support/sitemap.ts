import type { APIRequestContext } from '@playwright/test'

/** Contenuto di tutte le sitemap del sito, a partire da quella indicata in robots.txt. */
export async function readSitemaps(request: APIRequestContext): Promise<string> {
  const robots = await (await request.get('/robots.txt')).text()
  const sitemapUrl = /Sitemap: (\S+)/.exec(robots)![1]!
  const index = await (await request.get(new URL(sitemapUrl).pathname)).text()
  const urls = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => new URL(url!).pathname)
  const maps = await Promise.all(urls.map(async (url) => (await request.get(url)).text()))
  return maps.join('\n')
}

/** Percorsi di tutte le pagine elencate nelle sitemap. */
export async function sitemapPaths(request: APIRequestContext): Promise<string[]> {
  const content = await readSitemaps(request)
  const paths = [...content.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    ([, url]) => new URL(url!).pathname,
  )
  return [...new Set(paths)].sort()
}
