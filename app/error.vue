<!-- Pagina di errore, senza stile. Non mostra mai dettagli tecnici. -->
<script setup lang="ts">
import type { NuxtError } from '#app'

const { error } = defineProps<{ error: NuxtError }>()

const { t } = useI18n()
const localePath = useLocalePath()
const isNotFound = computed(() => error.statusCode === 404)
const title = computed(() => t(isNotFound.value ? 'error.notFoundTitle' : 'error.genericTitle'))

const localeHead = useLocaleHead({ seo: false })
useHead(() => ({
  title: title.value,
  htmlAttrs: localeHead.value.htmlAttrs,
  meta: [{ name: 'robots', content: 'noindex' }],
}))
</script>

<template>
  <main>
    <h1>{{ title }}</h1>
    <p>{{ t(isNotFound ? 'error.notFoundText' : 'error.genericText') }}</p>
    <p>
      <!-- Collegamento normale: ricarica la pagina e azzera lo stato di errore -->
      <a :href="localePath('/')">{{ t('error.backHome') }}</a>
    </p>
  </main>
</template>
