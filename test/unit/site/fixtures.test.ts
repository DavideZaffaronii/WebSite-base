/**
 * Le configurazioni di prova si sommano a quella del progetto: devono restare valide qualunque cosa
 * il progetto dichiari, altrimenti i test della base si fermano senza che lui abbia sbagliato.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { findConfigProblems } from '../../../modules/site/checks.ts'
import type { SiteConfig } from '../../../modules/site/load.ts'
import type { CookieEntry } from '../../../shared/site/cookies.ts'
import type { LimitsInput } from '../../../shared/site/limits-schema.ts'
import type { Site } from '../../../shared/site/site-schema.ts'
import { exampleConfig } from '../../helpers/site-config.ts'

const DAY = 86_400

/** Un progetto con i nomi degli esempi in docs/, i più probabili, e un piano email più grande. */
async function mockProject() {
  const { cookies } = await vi.importActual<{ cookies: CookieEntry[] }>('../../../site/cookies.ts')
  const { site } = await vi.importActual<{ site: Site }>('../../../site/site.ts')
  const { limits } = await vi.importActual<{ limits: LimitsInput }>('../../../site/limits.ts')
  const names = ['_stats_*', '_stats', '_ga', '_ga_*', 'sessione']
  const others = cookies.filter(({ name }) => !names.includes(name))
  vi.doMock('../../../site/cookies.ts', () => ({
    cookies: [
      ...others,
      ...names.map((name) => ({ ...cookies[0]!, name, category: 'analytics' as const })),
    ],
  }))
  vi.doMock('../../../site/site.ts', () => ({
    site: {
      ...site,
      thirdPartyServices: ['statistiche', 'stats'].map((id) => ({
        id,
        name: 'Servizio del progetto',
        category: 'analytics' as const,
        csp: { 'script-src': ['https://stats.example'] },
      })),
    },
  }))
  vi.doMock('../../../site/limits.ts', () => ({
    limits: {
      ...limits,
      request: {
        ...limits.request,
        pages: {
          account: {
            paths: ['/account', '/account/**'],
            readBurst: { binding: 'PAGE_LIMITER', limit: 120, periodSeconds: 60 },
          },
        },
      },
      quotas: {
        ...limits.quotas,
        contactPerSender: { windows: [{ limit: 1, seconds: DAY }] },
        autoReplyPerRecipient: { windows: [{ limit: 2, seconds: DAY }] },
        loginPerIp: { windows: [{ limit: 5, seconds: 600 }] },
      },
      email: {
        ...limits.email,
        dailyCap: 5000,
        ceilings: { ...limits.email.ceilings, security: 5000, login: 4000 },
      },
    } satisfies LimitsInput,
  }))
}

async function loadFixture(name: 'site-example' | 'site-variant'): Promise<SiteConfig> {
  const load = (file: string) => import(`../../fixtures/${name}/${file}.ts`)
  const { cookies } = await load('cookies')
  const { site } = await load('site')
  const { limits } = await load('limits')
  return { ...exampleConfig, cookies, site, limits }
}

afterEach(() => {
  for (const file of ['cookies', 'site', 'limits']) vi.doUnmock(`../../../site/${file}.ts`)
  vi.resetModules()
})

describe.each(['site-example', 'site-variant'] as const)('%s', (name) => {
  it('resta valida con le aggiunte di un progetto', async () => {
    vi.resetModules()
    await mockProject()
    expect(findConfigProblems(await loadFixture(name))).toEqual([])
  })
})

it('site-variant aggiunge il suo gruppo di pagine a quelli del progetto, senza toglierli', async () => {
  vi.resetModules()
  await mockProject()
  const { limits } = await loadFixture('site-variant')
  const groups = Object.keys((limits as LimitsInput).request.pages ?? {})
  expect(groups).toEqual(['account', expect.stringContaining('e2e-fixture')])
})

it('site-variant aggiunge il suo servizio a quelli del progetto, senza toglierli', async () => {
  vi.resetModules()
  await mockProject()
  const { site } = await loadFixture('site-variant')
  const ids = site.thirdPartyServices.map(({ id }) => id)
  expect(ids).toEqual(['statistiche', 'stats', expect.any(String)])
  expect(new Set(ids).size).toBe(ids.length)
})
