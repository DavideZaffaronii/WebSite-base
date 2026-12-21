import { companySchema } from '../../shared/site/company-schema.ts'
import { limitsSchema, type Limits, type Quota } from '../../shared/site/limits-schema.ts'
import { LOCAL_MEDIA_BASE } from '../../shared/site/media-schema.ts'
import { resolveCspDirectives } from '../../shared/security/csp.ts'
import type { Site } from '../../shared/site/site-schema.ts'
import type { limits as projectLimits } from '../../site/limits.ts'
import type { SiteConfig } from './load.ts'

/**
 * Da dove si caricano le immagini: dal dominio del bucket R2 oppure, finché non è configurato,
 * dal Worker locale. MEDIA_LOCAL=true forza le immagini locali e serve ai test e2e: come i dati
 * di esempio, è ammessa solo insieme ad ALLOW_EXAMPLE_DATA=true.
 */
export function resolveMediaBase(
  mediaDomain: string | null,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (env.MEDIA_LOCAL === 'true' && env.ALLOW_EXAMPLE_DATA !== 'true') {
    throw new Error('MEDIA_LOCAL serve solo ai test: richiede anche ALLOW_EXAMPLE_DATA=true')
  }
  return mediaDomain && env.MEDIA_LOCAL !== 'true' ? `https://${mediaDomain}` : LOCAL_MEDIA_BASE
}

/** In locale le trasformazioni di Cloudflare non esistono: si usano le varianti già pronte. */
export const usesImageTransformations = ({
  imageTransformations,
  mediaDomain,
}: Pick<Site, 'imageTransformations' | 'mediaDomain'>): boolean =>
  imageTransformations && resolveMediaBase(mediaDomain) !== LOCAL_MEDIA_BASE

/** Solo questi dati finiscono nel browser: niente destinatario del form, limiti o nomi interni. */
export function publicSiteData(config: SiteConfig) {
  const { site, company } = config
  const { content, form } = limitsSchema.parse(config.limits)
  const mediaBase = resolveMediaBase(site.mediaDomain)
  return {
    company: companySchema.parse(company),
    site: {
      projectName: site.projectName,
      domain: site.domain,
      locales: site.locales,
      defaultLocale: site.defaultLocale,
      themeColor: site.themeColor,
      policyVersion: site.policyVersion,
      legalPages: site.legalPages,
      thirdPartyServices: site.thirdPartyServices.map(({ id, name, category }) => ({
        id,
        name,
        category,
      })),
    },
    cookies: config.cookies,
    media: config.media,
    mediaBase,
    imageTransformations: usesImageTransformations(site),
    formLimits: {
      nameMaxLength: content.nameMaxLength,
      emailMaxLength: content.emailMaxLength,
      messageMaxLength: content.messageMaxLength,
      maxLinks: content.maxLinks,
      minSeconds: form.minSeconds,
    },
  }
}

/** I nomi delle quote e delle classi di email restano controllati dai tipi. */
type ProjectLimits = typeof projectLimits
export type ServerLimits = Omit<Limits, 'quotas' | 'email'> & {
  quotas: Record<keyof ProjectLimits['quotas'], Quota>
  email: Omit<Limits['email'], 'ceilings'> & {
    ceilings: Record<keyof ProjectLimits['email']['ceilings'], number>
  }
}

/** Dati per il codice server (`#site-server`), già controllati e con i valori predefiniti. */
export function serverSiteData(config: SiteConfig) {
  const mediaBase = resolveMediaBase(config.site.mediaDomain)
  return {
    company: companySchema.parse(config.company),
    site: config.site,
    cookies: config.cookies,
    limits: limitsSchema.parse(config.limits) as ServerLimits,
    mediaBase,
    securityHeaders: config.security.headers,
    cspDirectives: resolveCspDirectives(config.security.csp, {
      services: config.site.thirdPartyServices,
      mediaOrigin: mediaBase.startsWith('https://') ? mediaBase : null,
    }),
  }
}

export type PublicSiteData = ReturnType<typeof publicSiteData>
export type ServerSiteData = ReturnType<typeof serverSiteData>
