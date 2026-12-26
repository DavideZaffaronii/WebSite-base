import { defineSite } from '../../../shared/site/site-schema.ts'

export const site = defineSite({
  projectName: 'Azienda Esempio',
  // Un altro nome solo per build-block.test.ts: come un progetto nato dalla base
  workerName: process.env.FIXTURE_WORKER_NAME ?? 'web-base',
  domain: 'www.azienda.example',
  additionalDomains: [],
  previewDomain: null,
  mediaDomain: null,
  imageTransformations: false,
  locales: ['it', 'en'],
  defaultLocale: 'it',
  rootPage: 'worker',
  themeColor: '#ffffff',
  policyVersion: 1,
  // Percorsi che nessun progetto crea: il test sul blocco del build conta sulla loro assenza
  legalPages: {
    privacy: { it: '/it/prova-privacy', en: '/en/test-privacy' },
    cookie: { it: '/it/prova-cookie', en: '/en/test-cookies' },
    legalNotice: { it: '/it/prova-note-legali', en: '/en/test-legal-notice' },
    accessibility: { it: '/it/prova-accessibilita', en: '/en/test-accessibility' },
  },
  thirdPartyServices: [],
  email: {
    sender: { name: 'Azienda Esempio', address: 'noreply@mail.azienda.example' },
    contactRecipient: null,
    autoReply: false,
  },
})
