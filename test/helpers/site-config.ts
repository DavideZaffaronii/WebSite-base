import type { SiteConfig } from '../../modules/site/load.ts'
import { company } from '../../site/company.ts'
import { cookies } from '../../site/cookies.ts'
import { limits } from '../../site/limits.ts'
import { security } from '../../site/security.ts'
import { site } from '../../site/site.ts'

export const exampleConfig: SiteConfig = {
  dir: '/progetto/site',
  company,
  site,
  cookies,
  limits,
  security,
  media: {},
}
