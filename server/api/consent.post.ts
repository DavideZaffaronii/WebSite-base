/**
 * Reimposta dal server il cookie del consenso. Safari cancella dopo 7 giorni i cookie scritti da
 * JavaScript: senza questo passaggio il banner tornerebbe ogni settimana invece che ogni 6 mesi.
 * Il cookie viene ricostruito dai campi controllati, mai copiato da ciò che arriva.
 */
import { setCookie } from 'h3'
import { cookies, site } from '#site-server'
import { consentRecordSchema } from '../utils/consent-record'
import { CONSENT_COOKIE_NAME, categoriesNeedingConsent } from '../../shared/site/cookies'
import { SUCCESS, defineProtectedHandler } from '../utils/abuse/protected-handler'

export default defineProtectedHandler({
  purpose: 'consent',
  async handler({ event, env, guard, readJson }) {
    const now = guard.now()
    const record = await readJson(
      consentRecordSchema({
        optionalCategories: categoriesNeedingConsent(cookies),
        policyVersion: site.policyVersion,
        now,
      }),
    )
    // Stessi nome e percorso usati dalla libreria e, come lei, nessun attributo Domain
    // (app/utils/consent-config.ts): altrimenti il browser terrebbe due cookie diversi
    setCookie(event, CONSENT_COOKIE_NAME, JSON.stringify(record), {
      path: '/',
      sameSite: 'lax',
      secure: env.APP_ENV !== 'development',
      expires: new Date(record.expirationTime),
    })
    return SUCCESS
  },
})
