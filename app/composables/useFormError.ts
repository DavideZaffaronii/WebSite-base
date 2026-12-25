import type { FormError, ProjectFormError } from '~/utils/form-error'

const BASE_MESSAGES = 'contact.errors'

/**
 * Errore di un form e suo messaggio tradotto, uguale per ogni form del sito. Guida e esempio:
 * docs/FORM-CONTATTO.md, "Un altro form".
 *
 * `messages` è il gruppo di testi da usare, con le stesse chiavi di `contact.errors` in `base.json`:
 * quelli della base parlano di un messaggio da inviare. Una chiave che manca si prende da lì.
 *
 * `Type` elenca gli errori che conosce solo il progetto: `useFormError<'wrongPassword'>('login.errors')`
 * accetta anche `{ type: 'wrongPassword' }`, con il testo in `login.errors.wrongPassword`. Senza,
 * valgono solo quelli della base.
 */
export function useFormError<Type extends string = never>(messages: string = BASE_MESSAGES) {
  const { t, te } = useI18n()
  // I nomi della base restano suoi: un progetto non può dichiararne uno senza i campi che richiede
  type OwnError = ProjectFormError<Exclude<Type, FormError['type']>>
  const formError = ref(null) as Ref<FormError | OwnError | null>

  /** Vuoto se non ci sono errori. */
  const errorMessage = computed(() => {
    const error = formError.value
    if (!error) return ''
    const name = 'unit' in error ? `${error.type}.${error.unit}` : error.type
    const key = te(`${messages}.${name}`) ? `${messages}.${name}` : `${BASE_MESSAGES}.${name}`
    const count = 'count' in error ? error.count : undefined
    return count === undefined ? t(key) : t(key, { count }, count)
  })

  return { formError, errorMessage }
}
