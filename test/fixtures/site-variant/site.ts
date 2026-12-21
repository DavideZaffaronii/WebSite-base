import { site as base } from '../../../site/site.ts'
import { defineSite } from '../../../shared/site/site-schema.ts'

export const site = defineSite({
  ...base,
  rootPage: 'static',
  thirdPartyServices: [
    {
      id: 'statistiche',
      name: 'Statistiche di prova',
      category: 'analytics',
      csp: { 'script-src': ['https://stats.example'], 'connect-src': ['https://stats.example'] },
    },
  ],
  email: { ...base.email, autoReply: true },
})
