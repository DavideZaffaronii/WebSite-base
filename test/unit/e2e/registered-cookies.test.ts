import { describe, expect, it } from 'vitest'
import type { CookieEntry } from '../../../shared/site/cookies.ts'
import { unregisteredCookies } from '../../e2e/support/registered-cookies.ts'

const entry = (name: string): CookieEntry => ({
  name,
  provider: 'Questo sito',
  purpose: { it: 'Prova', en: 'Test' },
  duration: { it: '1 giorno', en: '1 day' },
  category: 'necessary',
  providerLocation: 'UE',
})

describe('cookie rimasti alla fine di un test e2e', () => {
  const registry = [entry('i18n_locale'), entry('__Host-app.session_token'), entry('_stats_*')]

  it('quelli che il registro non elenca fanno fallire il test, una volta sola e in ordine', () => {
    const names = ['zeta', 'i18n_locale', 'alfa', 'zeta', '_stats_2026', 'i18n_locale_2']
    expect(unregisteredCookies(names, registry)).toEqual(['alfa', 'i18n_locale_2', 'zeta'])
    expect(unregisteredCookies([], registry)).toEqual([])
    expect(unregisteredCookies(['i18n_locale'], [])).toEqual(['i18n_locale'])
  })

  it('un cookie registrato con il prefisso di HTTPS in locale arriva senza: è lo stesso', () => {
    // In locale non c'è HTTPS, e il browser non accetterebbe `__Host-`: il sito lo toglie
    expect(unregisteredCookies(['app.session_token'], registry)).toEqual([])
    expect(unregisteredCookies(['__Host-app.session_token'], registry)).toEqual([])
    expect(unregisteredCookies(['__Secure-i18n_locale'], registry)).toEqual([])
    // Un altro nome resta un altro nome
    expect(unregisteredCookies(['app.session', '__Host-app.oauth'], registry)).toEqual([
      '__Host-app.oauth',
      'app.session',
    ])
  })
})
