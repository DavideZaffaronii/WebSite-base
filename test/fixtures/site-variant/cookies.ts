import { cookies as base } from '../../../site/cookies.ts'
import { defineCookies } from '../../../shared/site/cookies.ts'

export const cookies = defineCookies([
  ...base,
  {
    name: '_stats_*',
    provider: 'Statistiche di prova',
    purpose: { it: 'Conta le visite.', en: 'Counts visits.' },
    duration: { it: '30 giorni', en: '30 days' },
    category: 'analytics',
    providerLocation: 'UE',
  },
])
