import { FetchError } from 'ofetch'
import { formLimits } from '#site-public'
import type { ApiErrorBody } from '#shared/api-errors'
import type { ContactField, ContactFieldError, ContactInput } from '#shared/schemas/contact'

export type ContactFormStatus = 'idle' | 'sending' | 'success' | 'error'

type FormError =
  | { type: 'summary' | 'invalid' | 'unavailable' | 'network' }
  | { type: 'rateLimited'; minutes: number }

const emptyValues = (): ContactInput => ({
  name: '',
  email: '',
  phone: '',
  message: '',
  marketing: false,
})

/** Zod si scarica solo quando si usa il form: non pesa sul caricamento della pagina. */
async function loadSchema() {
  const { createContactSchema } = await import('#shared/schemas/contact')
  return createContactSchema(formLimits)
}

function toFormError(error: unknown): FormError {
  if (!(error instanceof FetchError) || !error.response) return { type: 'network' }
  const code = (error.data as ApiErrorBody | undefined)?.error
  if (code === 'rate_limited') {
    const seconds = Number(error.response.headers.get('Retry-After')) || 60
    return { type: 'rateLimited', minutes: Math.max(1, Math.ceil(seconds / 60)) }
  }
  return { type: code === 'invalid' ? 'invalid' : 'unavailable' }
}

/**
 * Tutta la logica del form di contatto, senza grafica. Esempio d'uso: app/pages/contact.vue;
 * guida per costruire il form di un progetto: docs/FORM-CONTATTO.md.
 */
export function useContactForm() {
  const { t, locale } = useI18n()
  const { prepare: prepareProof, getProof, reset: resetProof } = useAltcha('contact')

  const values = reactive(emptyValues())
  /** Campo trappola: va collegato a un input nascosto alle persone. */
  const honeypot = ref('')
  const status = ref<ContactFormStatus>('idle')
  const isReady = ref(false)
  onMounted(() => {
    isReady.value = true
  })
  // Si conservano i codici e non i testi: cambiando lingua i messaggi si traducono
  const fieldErrors = ref<Partial<Record<ContactField, ContactFieldError>>>({})
  const formError = ref<FormError | null>(null)

  const maxLengths: Partial<Record<ContactField, number>> = {
    name: formLimits.nameMaxLength,
    email: formLimits.emailMaxLength,
    phone: 40,
    message: formLimits.messageMaxLength,
  }

  /** Messaggi tradotti, uno per campo non valido. */
  const errors = computed(
    () =>
      Object.fromEntries(
        Object.entries(fieldErrors.value).map(([field, code]) => {
          const max =
            code === 'too_many_links' ? formLimits.maxLinks : maxLengths[field as ContactField]
          return [field, t(`contact.fieldErrors.${code}`, { max })]
        }),
      ) as Partial<Record<ContactField, string>>,
  )

  /** Messaggio tradotto per l'intero form; vuoto se non ci sono errori. */
  const errorMessage = computed(() => {
    const error = formError.value
    if (!error) return ''
    if (error.type !== 'rateLimited') return t(`contact.errors.${error.type}`)
    return t('contact.errors.rateLimited', { minutes: error.minutes }, error.minutes)
  })

  /** Da chiamare quando la persona entra nel form (`@focusin`): prepara la verifica anti-bot. */
  function prepare(): void {
    prepareProof()
    void loadSchema()
  }

  async function validate() {
    const schema = await loadSchema()
    const result = schema.safeParse(toRaw(values))
    fieldErrors.value = result.success
      ? {}
      : Object.fromEntries(
          result.error.issues.map(({ path, message }) => [path[0], message as ContactFieldError]),
        )
    return result.success
  }

  /** Controlla e invia. Se restituisce false, `errors` e `errorMessage` dicono il perché. */
  async function submit(): Promise<boolean> {
    if (status.value === 'sending') return false
    status.value = 'sending'
    formError.value = null
    try {
      if (!(await validate())) {
        formError.value = { type: 'summary' }
        status.value = 'error'
        return false
      }
      const proof = await getProof()
      await $fetch('/api/contact', {
        method: 'POST',
        body: { ...proof, website: honeypot.value, locale: locale.value, contact: toRaw(values) },
        // Un secondo tentativo automatico potrebbe inviare due volte lo stesso messaggio
        retry: 0,
      })
      Object.assign(values, emptyValues())
      honeypot.value = ''
      status.value = 'success'
      resetProof()
      return true
    } catch (error) {
      formError.value = toFormError(error)
      status.value = 'error'
      resetProof()
      return false
    }
  }

  return {
    /** Valori da collegare con `v-model` */
    values,
    honeypot,
    status: readonly(status),
    errors,
    errorMessage,
    /** Lunghezze massime, per l'attributo `maxlength` */
    maxLengths,
    /** Falso finché JavaScript non è attivo: il pulsante di invio deve restare disattivato */
    isReady: readonly(isReady),
    prepare,
    submit,
  }
}
