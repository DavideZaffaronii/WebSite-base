<script setup lang="ts">
import type { NuxtError } from '#app'
import ProjectError from '#e2e-fixture-error'
import PageFrame from './PageFrame.vue'

defineProps<{ error: NuxtError }>()
</script>

<template>
  <PageFrame><ProjectError :error="error" /></PageFrame>
</template>
