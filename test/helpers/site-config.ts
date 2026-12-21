import type { SiteConfig } from '../../modules/site/load.ts'
import { company } from '../fixtures/site-example/company.ts'
import { cookies } from '../fixtures/site-example/cookies.ts'
import { limits } from '../fixtures/site-example/limits.ts'
import { security } from '../fixtures/site-example/security.ts'
import { site } from '../fixtures/site-example/site.ts'

/** Configurazione fissa: i test non devono dipendere dai dati che un progetto mette in `site/`. */
export const exampleConfig: SiteConfig = {
  dir: '/progetto/site',
  company,
  site,
  cookies,
  limits,
  security,
  media: {},
}
