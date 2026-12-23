<!--
  Imita un sito che per errore mostra senza controllo un testo scritto da altri, in ogni punto in cui
  una pagina può farlo. Lo script non deve partire: la CSP è l'ultima difesa.
-->
<script setup lang="ts">
import { INJECTED_SCRIPT } from '../names'

useSeoMeta({ title: 'Pagina di prova con uno script iniettato', description: INJECTED_SCRIPT })
// Come un colore o un testo scelto da un utente: lì dentro per il browser è solo testo
useHead({ style: [INJECTED_SCRIPT], noscript: [INJECTED_SCRIPT] })
</script>

<template>
  <main>
    <h1>Pagina di prova con uno script iniettato</h1>
    <!-- eslint-disable vue/no-v-html -- è proprio ciò che la pagina deve provare -->
    <div v-html="INJECTED_SCRIPT" />
    <Teleport to="body"><div v-html="INJECTED_SCRIPT" /></Teleport>
    <Teleport to="#teleports"><div v-html="INJECTED_SCRIPT" /></Teleport>
    <!-- eslint-enable vue/no-v-html -->
  </main>
</template>
