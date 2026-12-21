/** Sostituisce il modulo virtuale `#site-server` nei test unitari (vedi vitest.config.ts). */
import { serverSiteData } from '../../modules/site/site-data.ts'
import { exampleConfig } from './site-config.ts'

export const {
  company,
  site,
  cookies,
  limits,
  mediaBase,
  securityHeaders,
  cspDirectives,
}: ReturnType<typeof serverSiteData> = serverSiteData(exampleConfig)
