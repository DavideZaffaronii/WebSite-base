import type { APIRequestContext } from '@playwright/test'

/**
 * Contenuto di tutte le sitemap del sito, a partire da quella indicata in robots.txt. `server` è
 * l'indirizzo di un altro Worker dei test; senza, quello a cui punta `request`.
 */
export async function readSitemaps(request: APIRequestContext, server = ''): Promise<string> {
  const read = async (path: string) => (await request.get(`${server}${path}`)).text()
  const robots = await read('/robots.txt')
  const sitemapUrl = /Sitemap: (\S+)/.exec(robots)![1]!
  const index = await read(new URL(sitemapUrl).pathname)
  const urls = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => new URL(url!).pathname)
  const maps = await Promise.all(urls.map(read))
  return maps.join('\n')
}

/** Percorsi di tutte le pagine elencate nelle sitemap. */
export async function sitemapPaths(request: APIRequestContext, server = ''): Promise<string[]> {
  const content = await readSitemaps(request, server)
  const paths = [...content.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    ([, url]) => new URL(url!).pathname,
  )
  return [...new Set(paths)].sort()
}
