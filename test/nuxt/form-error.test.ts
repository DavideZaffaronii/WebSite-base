import { mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { siteText } from '../helpers/texts'

/** Come lo lancia `$fetch`: conta il nome, perché la classe non si può importare */
function fetchFailure(status?: number, error?: string, retryAfter?: string) {
  const headers = retryAfter === undefined ? undefined : { 'Retry-After': retryAfter }
  return Object.assign(new Error('richiesta non riuscita'), {
    name: 'FetchError',
    ...(status && { response: new Response(null, { status, headers }) }),
    ...(error && { data: { error } }),
  })
}

describe('toFormError', () => {
  it.each([
    ['rete assente', fetchFailure(), { type: 'network' }],
    ['un file del sito non scaricato', new TypeError('import'), { type: 'network' }],
    ['un guasto nel browser', new Error('altro'), { type: 'unavailable' }],
    ['dati rifiutati', fetchFailure(400, 'invalid'), { type: 'invalid' }],
    ['servizio non disponibile', fetchFailure(503, 'unavailable'), { type: 'unavailable' }],
    ['una risposta che non è nostra', fetchFailure(502), { type: 'unavailable' }],
  ])('%s', (_, error, expected) => {
    expect(toFormError(error)).toEqual(expected)
  })

  it.each([
    ['1', 'minutes', 1],
    ['61', 'minutes', 2],
    ['5400', 'minutes', 90],
    ['5401', 'hours', 2],
    ['86400', 'hours', 24],
    // Senza un'attesa leggibile si parla di un minuto, mai di "NaN"
    [undefined, 'minutes', 1],
    ['domani', 'minutes', 1],
  ])('limite superato, attesa di %s secondi: %s %i', (retryAfter, unit, count) => {
    const error = fetchFailure(429, 'rate_limited', retryAfter)
    expect(toFormError(error)).toEqual({ type: 'rateLimited', unit, count })
  })
})

describe('useFormError', () => {
  beforeEach(() => useNuxtApp().$i18n.setLocale('it'))

  async function setup(messages?: string) {
    let form!: ReturnType<typeof useFormError>
    await mountSuspended(
      defineComponent({
        setup() {
          form = useFormError(messages)
          return () => h('p', form.errorMessage.value)
        },
      }),
    )
    return form
  }

  it('dà il messaggio per chi legge, nella lingua scelta anche dopo l’errore', async () => {
    const { formError, errorMessage } = await setup()
    expect(errorMessage.value).toBe('')
    formError.value = { type: 'network' }
    expect(errorMessage.value).toBe(siteText('contact.errors.network'))
    await useNuxtApp().$i18n.setLocale('en')
    expect(errorMessage.value).toBe(siteText('contact.errors.network', 'en'))
  })

  it('accorda i numeri', async () => {
    const { formError, errorMessage } = await setup()
    const [one, many] = siteText('contact.errors.rateLimited.minutes').split(' | ')
    formError.value = { type: 'rateLimited', unit: 'minutes', count: 1 }
    expect(errorMessage.value).toBe(one!.replace('{count}', '1'))
    formError.value = { type: 'rateLimited', unit: 'minutes', count: 9 }
    expect(errorMessage.value).toBe(many!.replace('{count}', '9'))
  })

  it('usa i testi del progetto, e quelli della base per le chiavi che mancano', async () => {
    const { $i18n } = useNuxtApp()
    $i18n.mergeLocaleMessage('it', { prova: { errors: { invalid: 'Accesso non riuscito.' } } })
    const { formError, errorMessage } = await setup('prova.errors')
    formError.value = { type: 'invalid' }
    expect(errorMessage.value).toBe('Accesso non riuscito.')
    formError.value = { type: 'network' }
    expect(errorMessage.value).toBe(siteText('contact.errors.network'))
  })
})
