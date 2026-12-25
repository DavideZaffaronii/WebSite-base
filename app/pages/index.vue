<!-- Pagina segnaposto, senza stile: prova che build, dati aziendali e immagini funzionano. -->
<script setup lang="ts">
const { t, n } = useI18n()
const localePath = useLocalePath()
const company = useCompany()

useSeoMeta({ title: () => t('home.title'), description: () => t('home.description') })
</script>

<template>
  <main>
    <h1>{{ t('home.title') }}</h1>
    <p>{{ t('home.intro') }}</p>
    <p>
      <NuxtLink :to="localePath('contact')">{{ t('home.contactLink') }}</NuxtLink>
    </p>

    <h2>{{ t('home.imageHeading') }}</h2>
    <MediaImage name="esempio" sizes="(min-width: 768px) 640px, 100vw" priority />

    <h2>{{ t('home.companyHeading') }}</h2>
    <dl>
      <dt>{{ t('company.name') }}</dt>
      <dd>
        {{ company.ragioneSociale }}
        <!-- Vanno scritti accanto alla ragione sociale (art. 2250 c.c.) -->
        <template v-if="company.socioUnico"> · {{ t('company.soleShareholder') }}</template>
        <template v-if="company.inLiquidazione"> · {{ t('company.inLiquidation') }}</template>
      </dd>
      <dt>{{ t('company.legalForm') }}</dt>
      <dd>{{ company.formaGiuridica }}</dd>
      <template v-if="company.partitaIva">
        <dt>{{ t('company.vat') }}</dt>
        <dd>{{ company.partitaIva }}</dd>
      </template>
      <dt>{{ t('company.taxCode') }}</dt>
      <dd>{{ company.codiceFiscale }}</dd>
      <dt>{{ t('company.registeredOffice') }}</dt>
      <dd>
        {{ company.sedeLegale.via }}, {{ company.sedeLegale.cap }}
        {{ company.sedeLegale.comune }} ({{ company.sedeLegale.provincia }})
      </dd>
      <template v-if="company.ufficioRegistroImprese">
        <dt>{{ t('company.registry') }}</dt>
        <dd>{{ company.ufficioRegistroImprese }}</dd>
      </template>
      <template v-if="company.numeroREA">
        <dt>{{ t('company.rea') }}</dt>
        <dd>{{ company.numeroREA }}</dd>
      </template>
      <template v-if="company.capitaleSociale">
        <dt>{{ t('company.shareCapital') }}</dt>
        <dd>
          {{ n(company.capitaleSociale, 'currency') }}
          {{ company.interamenteVersato ? t('company.fullyPaid') : t('company.notFullyPaid') }}
        </dd>
      </template>
      <template v-if="company.pec">
        <dt>{{ t('company.pec') }}</dt>
        <dd>{{ company.pec }}</dd>
      </template>
      <dt>{{ t('company.email') }}</dt>
      <dd>
        <a :href="`mailto:${company.email}`">{{ company.email }}</a>
      </dd>
      <dt>{{ t('company.phone') }}</dt>
      <dd>
        <a :href="`tel:${company.telefono.e164}`">{{ company.telefono.display }}</a>
      </dd>
    </dl>
  </main>
</template>
