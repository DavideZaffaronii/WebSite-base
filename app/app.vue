<script setup lang="ts">
const site = useSite()
const localeHead = useLocaleHead()

// lang e dir sull'html, canonical, hreflang e Open Graph seguono la lingua corrente
useHead(() => ({
  htmlAttrs: localeHead.value.htmlAttrs,
  link: localeHead.value.link,
  meta: localeHead.value.meta,
}))
useHead({ meta: [{ name: 'theme-color', content: site.themeColor }] })
</script>

<template>
  <!-- Dice agli screen reader il titolo della nuova pagina a ogni cambio -->
  <NuxtRouteAnnouncer />
  <NuxtPage />
</template>
