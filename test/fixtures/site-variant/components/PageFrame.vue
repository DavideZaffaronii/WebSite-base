<!-- Menu e piè di pagina che un progetto avrebbe su ogni pagina, compresa quella di errore. -->
<script setup lang="ts">
const localePath = useLocalePath()
const id = useId()
</script>

<template>
  <header>
    <nav aria-label="Menu di prova">
      <a :href="localePath('/')">Pagina iniziale di prova</a>
      <a :href="`${localePath('/')}?da=menu`">Altra voce di prova</a>
    </nav>
  </header>
  <slot />
  <footer>
    <!-- Un secondo form, con gli stessi tipi di campo di quello dei contatti -->
    <form @submit.prevent>
      <label :for="id">Email per la newsletter di prova</label>
      <input :id="id" type="email" name="email" required />
      <label><input type="checkbox" name="consenso" /> Accetto</label>
      <button type="submit">Iscriviti (prova)</button>
    </form>
    <a :href="localePath('/')">Pagina iniziale di prova</a>
  </footer>
</template>
