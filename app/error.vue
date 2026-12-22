<!-- Pagina di errore, senza stile. Non mostra mai dettagli tecnici. Testi: useErrorPage(). -->
<script setup lang="ts">
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()
const { versions } = await useErrorPage(() => props.error)
</script>

<template>
  <main>
    <h1>
      <template v-for="({ code, lang, title }, index) in versions" :key="code">
        <br v-if="index > 0" />
        <span :lang="lang">{{ title }}</span>
      </template>
    </h1>
    <div v-for="{ code, lang, text, homePath, homeLabel } in versions" :key="code" :lang="lang">
      <p>{{ text }}</p>
      <!-- Collegamento normale: ricarica la pagina e azzera lo stato di errore -->
      <p>
        <a :href="homePath">{{ homeLabel }}</a>
      </p>
    </div>
  </main>
</template>
