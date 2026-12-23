import { cookies as base } from '../../../site/cookies.ts'
import { defineCookies } from '../../../shared/site/cookies.ts'
import { FIXTURE_COOKIE } from './names.ts'

export const cookies = defineCookies([
  ...base,
  {
    name: FIXTURE_COOKIE.name,
    provider: 'Servizio di prova',
    purpose: FIXTURE_COOKIE.purpose,
    duration: { it: '30 giorni', en: '30 days' },
    category: 'analytics',
    providerLocation: 'UE',
  },
])
