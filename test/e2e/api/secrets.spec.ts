/**
 * I segreti esistono davvero solo nel Worker in esecuzione: qui si controlla che nessuna sua risposta
 * li contenga. I file del build li controlla test/output/build.test.ts.
 */
import { readFileSync } from 'node:fs'
import { postJson } from '../support/contact.ts'
import { expect, test } from '../support/fixtures.ts'

test('nessuna risposta del Worker contiene il valore di un segreto', async ({ request }) => {
  const values = readFileSync('.dev.vars', 'utf8')
    .split('\n')
    .map((line) => /^\w+=["']?(.+?)["']?$/.exec(line)?.[1] ?? '')
    .filter((value) => value.length >= 8)
  expect(values.length).toBeGreaterThanOrEqual(2)

  // Pagina renderizzata dal Worker: contiene la configurazione passata al browser. Deve arrivare davvero
  // da lì: i file, che hanno un `etag`, li controlla già build.test.ts
  const page = await request.get('/it/pagina-inesistente')
  expect(page.headers()).not.toHaveProperty('etag')

  const replies = [
    page,
    await request.get('/it/pagina-inesistente', { headers: { Accept: 'application/json' } }),
    await request.get('/api/inesistente'),
    await postJson(request, '/api/challenge', { purpose: 'contact' }),
    await postJson(request, '/api/challenge', { purpose: 'inesistente' }),
    await postJson(request, '/api/contact', {}),
    await postJson(request, '/api/consent', {}),
  ]
  for (const reply of replies) {
    const content = (await reply.text()) + JSON.stringify(reply.headers())
    // Solo vero o falso: il valore non deve comparire nemmeno nel messaggio di un test fallito
    const leaks = values.some((value) => content.includes(value))
    expect(leaks, `${reply.url()} (${reply.status()})`).toBe(false)
  }
})
