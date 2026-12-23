import { site as base } from '../../../site/site.ts'
import { defineSite } from '../../../shared/site/site-schema.ts'
import { FIXTURE_SERVICE } from './names.ts'

export const site = defineSite({
  ...base,
  rootPage: 'static',
  // Si aggiunge a quelli del progetto: senza, una sua pagina che ne usa uno non si aprirebbe
  thirdPartyServices: [
    ...base.thirdPartyServices,
    {
      id: FIXTURE_SERVICE.id,
      name: 'Servizio di prova',
      category: 'analytics',
      csp: { 'script-src': [FIXTURE_SERVICE.origin], 'connect-src': [FIXTURE_SERVICE.origin] },
    },
  ],
  email: { ...base.email, autoReply: true },
})
