import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { CompanyInput } from '../../shared/site/company-schema.ts'
import type { CookieEntry } from '../../shared/site/cookies-schema.ts'
import type { LimitsInput } from '../../shared/site/limits-schema.ts'
import type { MediaManifest } from '../../shared/site/media-schema.ts'
import type { SecurityConfig } from '../../shared/security/csp.ts'
import type { Site } from '../../shared/site/site-schema.ts'
import { readFile } from 'node:fs/promises'

export interface SiteConfig {
  dir: string
  company: CompanyInput
  site: Site
  cookies: CookieEntry[]
  security: SecurityConfig
  limits: LimitsInput
  media: MediaManifest
}

/**
 * Cartella della configurazione: sempre `site/`. I test e2e ne usano una alternativa tramite
 * SITE_DIR, ammessa solo insieme ad ALLOW_EXAMPLE_DATA=true: non può servire per un sito reale.
 */
export function resolveSiteDir(rootDir: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!env.SITE_DIR) return resolve(rootDir, 'site')
  if (env.ALLOW_EXAMPLE_DATA !== 'true') {
    throw new Error('SITE_DIR serve solo ai test: richiede anche ALLOW_EXAMPLE_DATA=true')
  }
  return resolve(rootDir, env.SITE_DIR)
}

export async function loadSiteConfig(rootDir: string): Promise<SiteConfig> {
  const dir = resolveSiteDir(rootDir)
  const load = (file: string) => import(pathToFileURL(resolve(dir, file)).href)
  const [{ company }, { site }, { cookies }, { security }, { limits }, media] = await Promise.all([
    load('company.ts'),
    load('site.ts'),
    load('cookies.ts'),
    load('security.ts'),
    load('limits.ts'),
    readFile(resolve(dir, 'media.json'), 'utf8').then((text) => JSON.parse(text)),
  ])
  return { dir, company, site, cookies, security, limits, media }
}
