import type { FormError } from '~/utils/form-error'

const BASE_MESSAGES = 'contact.errors'

/**
 * Errore di un form e suo messaggio tradotto, uguale per ogni form del sito. Guida e esempio:
 * docs/FORM-CONTATTO.md, "Un altro form".
 *
 * `messages` è il gruppo di testi da usare, con le stesse chiavi di `contact.errors` in `base.json`:
 * quelli della base parlano di un messaggio da inviare. Una chiave che manca si prende da lì.
 */
export function useFormError(messages: string = BASE_MESSAGES) {
  const { t, te } = useI18n()
  const formError = ref<FormError | null>(null)

  /** Vuoto se non ci sono errori. */
  const errorMessage = computed(() => {
    const error = formError.value
    if (!error) return ''
    const name = error.type === 'rateLimited' ? `rateLimited.${error.unit}` : error.type
    const key = te(`${messages}.${name}`) ? `${messages}.${name}` : `${BASE_MESSAGES}.${name}`
    return 'count' in error ? t(key, { count: error.count }, error.count) : t(key)
  })

  return { formError, errorMessage }
}
