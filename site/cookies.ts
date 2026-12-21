/**
 * Registro dei cookie: ogni cookie che il sito imposta davvero deve comparire qui.
 * Da questo elenco dipendono il banner (mostrato solo se c'è almeno un cookie non tecnico)
 * e la cookie policy. Come aggiungere un servizio: docs/COOKIE.md.
 */
import {
  CONSENT_COOKIE_NAME,
  LOCALE_COOKIE_NAME,
  defineCookies,
} from '../shared/site/cookies-schema.ts'

export const cookies = defineCookies([
  // --- Cookie tecnici della base ---
  {
    name: CONSENT_COOKIE_NAME,
    provider: 'Questo sito / This website',
    purpose: {
      it: 'Ricorda le scelte sui cookie, con data, versione della policy e un identificativo casuale del consenso.',
      en: 'Remembers your cookie choices, with date, policy version and a random consent identifier.',
    },
    duration: { it: '6 mesi', en: '6 months' },
    category: 'necessary',
    providerLocation: 'UE',
  },
  {
    name: LOCALE_COOKIE_NAME,
    provider: 'Questo sito / This website',
    purpose: {
      it: 'Ricorda la lingua scelta, per non rilevarla di nuovo a ogni visita.',
      en: 'Remembers the chosen language, so that it is not detected again on every visit.',
    },
    duration: { it: '1 anno', en: '1 year' },
    category: 'necessary',
    providerLocation: 'UE',
  },
  // --- Cookie del progetto: aggiungili da qui in poi ---
])
