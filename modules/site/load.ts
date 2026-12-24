import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { CompanyInput } from '../../shared/site/company-schema.ts'
import type { CookieEntry } from '../../shared/site/cookies.ts'
import type { LimitsInput } from '../../shared/site/limits-schema.ts'
import type { MediaManifest } from '../../shared/site/media.ts'
import type { SecurityConfig } from '../../shared/security/csp.ts'
import type { Site } from '../../shared/site/site-schema.ts'
import type { Templates } from '../../shared/site/template-schema.ts'

export interface SiteConfig {
  dir: string
  company: CompanyInput
  site: Site
  cookies: CookieEntry[]
  security: SecurityConfig
  limits: LimitsInput
  logEvents: readonly string[]
  media: MediaManifest
}

/**
 * Cartella della configurazione: sempre `site/`. I test ne usano una alternativa tramite SITE_DIR,
 * che blocca la pubblicazione (`findPublishBlockers`): non può servire per un sito reale.
 */
export function resolveSiteDir(rootDir: string, env: NodeJS.ProcessEnv = process.env): string {
  return resolve(rootDir, env.SITE_DIR || 'site')
}

export async function loadSiteConfig(rootDir: string): Promise<SiteConfig> {
  const dir = resolveSiteDir(rootDir)
  const load = (file: string) => import(pathToFileURL(resolve(dir, file)).href)
  // La configurazione dei test non ha immagini proprie: usa quelle di site/
  const mediaDir = existsSync(resolve(dir, 'media.json')) ? dir : resolve(rootDir, 'site')
  const [{ company }, { site }, { cookies }, { security }, { limits }, { logEvents }, media] =
    await Promise.all([
      load('company.ts'),
      load('site.ts'),
      load('cookies.ts'),
      load('security.ts'),
      load('limits.ts'),
      load('log-events.ts'),
      readFile(resolve(mediaDir, 'media.json'), 'utf8').then((text) => JSON.parse(text)),
    ])
  return { dir, company, site, cookies, security, limits, logEvents, media }
}

/** A parte da `SiteConfig`: riguarda wrangler.jsonc, che è uno solo anche con la configurazione dei test. */
export async function loadTemplates(rootDir: string): Promise<Templates> {
  const file = [resolveSiteDir(rootDir), resolve(rootDir, 'site')]
    .map((dir) => resolve(dir, 'template.ts'))
    .find((path) => existsSync(path))
  return file ? (await import(pathToFileURL(file).href)).templates : []
}
