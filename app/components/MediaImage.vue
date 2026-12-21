<!--
  Modo previsto per mostrare un'immagine di site/media.json: aggiunge da solo alt, dimensioni,
  formati e varianti. È logica, senza stile: class e altri attributi vanno sul tag <img>.
  Non usare <NuxtPicture>: scrive un attributo onerror inline, vietato dalla CSP (docs/IMMAGINI.md).
-->
<script setup lang="ts">
defineOptions({ inheritAttrs: false })

const {
  name,
  sizes = '100vw',
  priority = false,
} = defineProps<{
  /** Nome in site/media.json */
  name: string
  /** Larghezza occupata nella pagina, es. "(min-width: 768px) 50vw, 100vw" */
  sizes?: string
  /** Solo per l'immagine principale, visibile subito: caricata per prima invece che in ritardo */
  priority?: boolean
}>()

const findMedia = useMediaLookup()
const image = computed(() => findMedia(name))
const avif = computed(() => image.value.sources.find(({ type }) => type === 'image/avif'))
const webp = computed(() => image.value.sources.find(({ type }) => type === 'image/webp'))
</script>

<template>
  <picture>
    <source v-if="avif" :type="avif.type" :srcset="avif.srcset" :sizes="sizes" />
    <img
      v-bind="$attrs"
      :src="image.url(960)"
      :srcset="webp?.srcset"
      :sizes="sizes"
      :alt="image.alt.value"
      :width="image.width"
      :height="image.height"
      :loading="priority ? 'eager' : 'lazy'"
      :fetchpriority="priority ? 'high' : undefined"
      decoding="async"
    />
  </picture>
</template>
