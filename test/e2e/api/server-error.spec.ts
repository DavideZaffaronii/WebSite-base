/** Un errore imprevisto: chi chiama riceve una risposta generica, la causa resta nei log. */
import { localUrl, ports } from '../../../scripts/lib/e2e-ports.ts'
import { FIXTURE_FAULT } from '../../fixtures/site-variant/names.ts'
import { expect, test } from '../support/fixtures.ts'

// Un test per riga di log: quante ce ne devono essere lo controlla logs.spec.ts
for (const accept of FIXTURE_FAULT.accepts) {
  test(`un errore imprevisto non dice nulla di sé: ${accept}`, async ({ request }) => {
    const url = `${localUrl(ports.variant)}${FIXTURE_FAULT.path}`
    const fault = await request.get(url, {
      headers: { Accept: accept, [FIXTURE_FAULT.header]: '1' },
    })
    expect(fault.status()).toBe(500)
    expect(fault.headers()['cache-control']).toBe('no-store')
    const text = await fault.text()
    expect(text).not.toContain(FIXTURE_FAULT.message)
    expect(text).not.toContain(FIXTURE_FAULT.type)
    expect(text).not.toMatch(/\.mjs|\bat \S+ \(/)
    // Senza l'intestazione l'errore non parte: gli altri test possono chiedere lo stesso indirizzo
    expect((await request.get(url, { headers: { Accept: accept } })).status()).toBe(404)
  })
}
