<!--
  Pagina contatti di riferimento, senza stile: mostra come usare useContactForm() e serve ai test.
  In un progetto si sostituisce con la grafica definitiva (docs/FORM-CONTATTO.md).
-->
<script setup lang="ts">
import type { ContactField } from '#shared/schemas/contact'

definePageMeta({ i18n: { paths: { it: '/contatti', en: '/contact' } } })

const { t } = useI18n()
const company = useCompany()
const privacyLink = useLegalLink('privacy')
const {
  formId,
  values,
  honeypot,
  status,
  errors,
  errorMessage,
  maxLengths,
  isReady,
  prepare,
  submit,
} = useContactForm()

useSeoMeta({ title: () => t('contact.title'), description: () => t('contact.description') })

const form = useTemplateRef<HTMLFormElement>('form')
const result = useTemplateRef<HTMLElement>('result')

/** Collega un campo al suo messaggio d'errore e all'eventuale suggerimento. */
function describe(field: ContactField, hint?: string) {
  const ids = [hint, errors.value[field] && `contact-${field}-error`].filter(Boolean)
  return {
    'aria-invalid': errors.value[field] ? ('true' as const) : undefined,
    'aria-describedby': ids.length > 0 ? ids.join(' ') : undefined,
  }
}

async function send() {
  await submit()
  await nextTick()
  // Porta chi usa la tastiera o uno screen reader al primo errore, oppure all'esito
  const firstInvalid = form.value?.querySelector<HTMLElement>('[aria-invalid="true"]')
  ;(firstInvalid ?? result.value)?.focus()
}
</script>

<template>
  <main>
    <h1>{{ t('contact.title') }}</h1>

    <!-- Nessun `action`: si invia solo con JavaScript. `method="post"` evita, in ogni caso, che i
         dati finiscano nell'indirizzo della pagina -->
    <form
      :id="formId"
      ref="form"
      method="post"
      novalidate
      :aria-label="t('contact.formLabel')"
      @focusin="prepare"
      @submit.prevent="send"
    >
      <p>{{ t('contact.requiredNote') }}</p>

      <p>
        <label for="contact-name">{{ t('contact.name') }}</label>
        <input
          id="contact-name"
          v-model="values.name"
          name="name"
          type="text"
          autocomplete="name"
          required
          :maxlength="maxLengths.name"
          v-bind="describe('name')"
        />
        <span v-if="errors.name" id="contact-name-error">{{ errors.name }}</span>
      </p>

      <p>
        <label for="contact-email">{{ t('contact.email') }}</label>
        <input
          id="contact-email"
          v-model="values.email"
          name="email"
          type="email"
          inputmode="email"
          autocomplete="email"
          autocapitalize="none"
          spellcheck="false"
          required
          :maxlength="maxLengths.email"
          v-bind="describe('email')"
        />
        <span v-if="errors.email" id="contact-email-error">{{ errors.email }}</span>
      </p>

      <p>
        <label for="contact-phone">{{ t('contact.phone') }}</label>
        <input
          id="contact-phone"
          v-model="values.phone"
          name="phone"
          type="tel"
          inputmode="tel"
          autocomplete="tel"
          :maxlength="maxLengths.phone"
          v-bind="describe('phone', 'contact-phone-hint')"
        />
        <span id="contact-phone-hint">{{ t('contact.phoneHint') }}</span>
        <span v-if="errors.phone" id="contact-phone-error">{{ errors.phone }}</span>
      </p>

      <p>
        <label for="contact-message">{{ t('contact.message') }}</label>
        <textarea
          id="contact-message"
          v-model="values.message"
          name="message"
          rows="6"
          required
          :maxlength="maxLengths.message"
          v-bind="describe('message')"
        />
        <span v-if="errors.message" id="contact-message-error">{{ errors.message }}</span>
      </p>

      <!-- Trappola per i bot: fuori dallo schermo e ignorata da tastiera e screen reader -->
      <p aria-hidden="true" class="absolute -left-[9999px]">
        <label for="contact-website">{{ t('contact.honeypot') }}</label>
        <input
          id="contact-website"
          v-model="honeypot"
          name="website"
          type="text"
          tabindex="-1"
          autocomplete="off"
        />
      </p>

      <!-- Consenso separato, facoltativo e mai preselezionato -->
      <p>
        <input id="contact-marketing" v-model="values.marketing" name="marketing" type="checkbox" />
        <label for="contact-marketing">{{ t('contact.marketing') }}</label>
      </p>

      <!-- Disattivato finché JavaScript non è pronto. Durante l'invio basta `aria-disabled`:
           con `disabled` il pulsante perderebbe il focus -->
      <button type="submit" :disabled="!isReady" :aria-disabled="status === 'sending'">
        {{ t(status === 'sending' ? 'contact.sending' : 'contact.submit') }}
      </button>

      <p>
        {{ t('contact.privacyNote') }}
        <NuxtLink :to="privacyLink">{{ t('contact.privacyLink') }}</NuxtLink>
      </p>
    </form>

    <!-- Sempre presente nella pagina: gli screen reader annunciano solo ciò che cambia al suo interno -->
    <div ref="result" aria-live="polite" tabindex="-1">
      <p v-if="status === 'success'">{{ t('contact.success') }}</p>
      <p v-else-if="errorMessage">{{ errorMessage }}</p>
    </div>

    <!-- Con JavaScript attivo il browser legge il contenuto come testo: la differenza è prevista -->
    <noscript data-allow-mismatch="children">
      <p>
        {{ t('contact.noscript') }}
        <a :href="`mailto:${company.email}`">{{ company.email }}</a>,
        <a :href="`tel:${company.telefono.e164}`">{{ company.telefono.display }}</a>
      </p>
    </noscript>

    <h2>{{ t('contact.directContacts') }}</h2>
    <ul>
      <li>
        <a :href="`mailto:${company.email}`">{{ company.email }}</a>
      </li>
      <li>
        <a :href="`tel:${company.telefono.e164}`">{{ company.telefono.display }}</a>
      </li>
    </ul>
  </main>
</template>
