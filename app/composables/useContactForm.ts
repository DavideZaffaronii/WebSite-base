import { formLimits } from '#site-public'
import type { ApiErrorBody } from '#shared/api-errors'
import type { ContactField, ContactFieldError, ContactInput } from '#shared/schemas/contact'

export type ContactFormStatus = 'idle' | 'sending' | 'success' | 'error'

type FormError =
  | { type: 'summary' | 'invalid' | 'unavailable' | 'network' }
  | { type: 'rateLimited'; unit: 'minutes' | 'hours'; count: number }

const emptyValues = (): ContactInput => ({
  name: '',
  email: '',
  phone: '',
  message: '',
  marketing: false,
})

/** Oltre questi tempi si mostra un errore: il server risponde sempre prima (limiti in site/limits.ts) */
const SUBMIT_TIMEOUT_MS = 20_000

/** Attesa oltre la quale il messaggio parla di ore */
const MAX_WAIT_IN_MINUTES = 90

/** `id` da dare al `<form>`: serve a ritrovare ciò che è stato scritto prima dell'idratazione. */
const FORM_ID = 'contact-form'

/**
 * Su una rete lenta si può iniziare a scrivere (o usare la compilazione automatica) prima che
 * JavaScript sia pronto: senza questo passaggio Vue svuoterebbe i campi. Richiede che l'attributo
 * `name` di ogni campo sia uguale al nome in `values`.
 */
function readTypedValues(): Partial<ContactInput> {
  const form = document.getElementById(FORM_ID)
  if (!(form instanceof HTMLFormElement)) return {}
  const typed: Partial<ContactInput> = {}
  for (const [name, empty] of Object.entries(emptyValues())) {
    const field = form.elements.namedItem(name)
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) continue
    const value = typeof empty === 'boolean' ? (field as HTMLInputElement).checked : field.value
    Object.assign(typed, { [name]: value })
  }
  return typed
}

/** Zod si scarica solo quando si usa il form: non pesa sul caricamento della pagina. */
async function loadSchema() {
  const { createContactSchema } = await import('#shared/schemas/contact')
  return createContactSchema(formLimits)
}

/** Errore di `$fetch`. Si riconosce dal nome: la classe sta in un pacchetto interno di Nuxt. */
interface FetchFailure extends Error {
  response?: Response
  data?: ApiErrorBody
}
const isFetchFailure = (error: unknown): error is FetchFailure =>
  error instanceof Error && error.name === 'FetchError'

function toFormError(error: unknown): FormError {
  if (!isFetchFailure(error)) {
    // TypeError: non è stato possibile scaricare un file del sito. Il resto è un guasto nostro
    return { type: error instanceof TypeError ? 'network' : 'unavailable' }
  }
  if (!error.response) return { type: 'network' }
  const code = error.data?.error
  if (code === 'rate_limited') {
    const minutes = Math.ceil((Number(error.response.headers.get('Retry-After')) || 60) / 60)
    // I limiti giornalieri possono chiedere un giorno di attesa: "1440 minuti" non dice nulla
    return minutes > MAX_WAIT_IN_MINUTES
      ? { type: 'rateLimited', unit: 'hours', count: Math.ceil(minutes / 60) }
      : { type: 'rateLimited', unit: 'minutes', count: Math.max(1, minutes) }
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
  const { isHydrating } = useNuxtApp()
  onBeforeMount(() => {
    if (isHydrating) Object.assign(values, readTypedValues())
  })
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
    if (error.type === 'rateLimited') {
      const { unit, count } = error
      return t(`contact.errors.rateLimited.${unit}`, { count }, count)
    }
    if (error.type === 'summary') {
      const count = Object.keys(fieldErrors.value).length
      return t('contact.errors.summary', { count }, count)
    }
    return t(`contact.errors.${error.type}`)
  })

  /** Da chiamare quando la persona entra nel form (`@focusin`): prepara la verifica anti-bot. */
  function prepare(): void {
    prepareProof()
    void loadSchema()
  }

  async function validate(input: ContactInput) {
    const schema = await loadSchema()
    const result = schema.safeParse(input)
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
    // Copia: ciò che si modifica durante l'attesa non deve partire senza controlli
    const input = { ...values }
    try {
      if (!(await validate(input))) {
        formError.value = { type: 'summary' }
        status.value = 'error'
        return false
      }
      const proof = await getProof()
      await $fetch('/api/contact', {
        method: 'POST',
        body: { ...proof, referral: honeypot.value, locale: locale.value, contact: input },
        // Un secondo tentativo automatico potrebbe inviare due volte lo stesso messaggio
        retry: 0,
        timeout: SUBMIT_TIMEOUT_MS,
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
    /** Da mettere come `id` del `<form>` */
    formId: FORM_ID,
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
