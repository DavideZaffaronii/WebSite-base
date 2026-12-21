/**
 * Aggiunte del progetto a `yarn test:e2e`: variabili, finti servizi e preparazione dei dati.
 * Spiegazione e tipi: scripts/lib/e2e-setup.ts. Nella base è vuoto.
 *
 * Esempio:
 *   export const projectSetup = defineE2eSetup({
 *     vars: ({ name }, { fakeServices }) =>
 *       name === 'production' ? {} : { TEST_GOOGLE_URL: fakeServices },
 *     fakeService: ({ method, url }) =>
 *       `${method} ${url.pathname}` === 'POST /token' ? { status: 200, body: { ok: true } } : null,
 *   })
 */
import { defineE2eSetup } from '../../scripts/lib/e2e-setup.ts'

export const projectSetup = defineE2eSetup({})
