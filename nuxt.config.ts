import tailwindcss from '@tailwindcss/vite'
import { loadSiteConfig } from './modules/site/load'
import { usesImageTransformations } from './modules/site/site-data'
import { LOCALE_COOKIE_NAME } from './shared/site/cookies'

const { site } = await loadSiteConfig(import.meta.dirname)

const languages = {
  it: { language: 'it-IT', name: 'Italiano' },
  en: { language: 'en-US', name: 'English' },
}

// Build alternativo usato dai test e2e: cartelle separate, così non sovrascrive quello normale
const variant = process.env.BUILD_VARIANT ? `-${process.env.BUILD_VARIANT}` : ''

export default defineNuxtConfig({
  // La cartella modules/ viene caricata da sola: site, worker
  modules: [
    '@nuxt/eslint',
    '@nuxtjs/i18n',
    '@nuxt/fonts',
    '@nuxt/image',
    '@nuxtjs/robots',
    '@nuxtjs/sitemap',
  ],

  css: ['~/assets/css/main.css'],

  site: { url: `https://${site.domain}`, name: site.projectName },

  // CSS sempre in file separati: la CSP vieta i tag <style>
  features: { inlineStyles: false },

  // Maiuscole e minuscole contano, come per i file statici e per routeRules. Senza, a /IT/contatti il
  // Worker creerebbe la stessa pagina di /it/contatti, anche in un sito tutto statico. Con Nuxt 5 è il
  // valore predefinito. Non si aggiunge `strict`, che vale per la barra finale: i link che ce l'hanno
  // darebbero 404, mentre le pagine statiche rimandano già all'indirizzo senza, e le altre lo dichiarano
  // come canonico
  router: { options: { sensitive: true } },

  buildDir: `.nuxt${variant}`,

  compatibilityDate: '2026-12-01',

  nitro: {
    preset: 'cloudflare_module',
    output: { dir: `.output${variant}` },
    // main e assets sono in wrangler.jsonc: la configurazione generata da Nitro non ammette ambienti
    cloudflare: { deployConfig: false },
    prerender: {
      // La base prerenderizza solo la homepage; i progetti aggiungono qui o in routeRules
      routes: ['/robots.txt', ...site.locales.map((locale) => `/${locale}`)],
      crawlLinks: false,
      failOnError: true,
      // it.html invece di it/index.html: /it risponde subito, senza redirect a /it/
      autoSubfolderIndex: false,
      // "/" dipende dalla lingua di chi visita: vedi rootPage in site/site.ts
      ignore: [/^\/$/],
    },
  },

  vite: { plugins: [tailwindcss()] },

  sitemap: {
    // Creata al build, come file statici
    zeroRuntime: true,
    credits: false,
    exclude: [/^\/$/],
  },

  telemetry: false,

  typescript: { strict: true, typeCheck: 'build' },

  image: {
    // Varianti già pronte su R2 (yarn media:sync): nessuna trasformazione a runtime
    // Alternativa disattivata, si accende con imageTransformations in site/site.ts
    provider: usesImageTransformations(site) ? 'cloudflare' : 'media',
    providers: { media: { name: 'media', provider: '~/providers/media.ts' } },
    cloudflare: { baseURL: '/' },
  },

  // Solo font locali (public/fonts/): nessun download da servizi esterni
  fonts: {
    providers: {
      adobe: false,
      bunny: false,
      fontshare: false,
      fontsource: false,
      google: false,
      googleicons: false,
      npm: false,
    },
  },

  i18n: {
    strategy: 'prefix',
    // Percorsi tradotti dichiarati nelle pagine: definePageMeta({ i18n: { paths: { it, en } } })
    customRoutes: 'meta',
    defaultLocale: site.defaultLocale,
    baseUrl: `https://${site.domain}`,
    // base.json: testi della base, da non modificare nelle derivate. project.json: testi del progetto
    locales: site.locales.map((code) => ({
      code,
      ...languages[code],
      files: [`${code}/base.json`, `${code}/project.json`],
    })),
    detectBrowserLanguage: {
      redirectOn: 'root',
      useCookie: true,
      cookieKey: LOCALE_COOKIE_NAME,
      cookieSecure: true,
    },
  },

  // --- Aggiunte del progetto: da qui in poi (routeRules, altri moduli…). Vedi docs/BASE-COMUNE.md ---

  // TUTTE LE PAGINE DIVENTANO FILE. Lo fa modules/static-pages/, che aggiunge le pagine di app/pages/
  // e accende il crawler dei link: `crawlLinks: false` qui sopra è la riga della base, lasciata
  // com'è per non creare conflitti nei merge, e non vale. In `nitro.prerender.routes`, sempre qui
  // sopra, vanno solo gli indirizzi di una pagina con un parametro che nessuna pagina collega.

  // Il 404 statico contiene già la pagina di errore, invece di una pagina vuota
  experimental: { prerenderErrorPages: true },

  // RENDERE DINAMICA UNA PAGINA, cioè farla creare dal Worker a ogni visita:
  //   1. qui, un percorso per lingua:
  //        routeRules: {
  //          '/it/disponibilita': { prerender: false },
  //          '/en/availability': { prerender: false },
  //        },
  //   2. in wrangler.jsonc: "not_found_handling": "none"
  // Senza il passo 2 il browser riceverebbe il 404 statico: il build se ne accorge e si ferma.
  //
  // AGGIUNGERE UN ENDPOINT chiamato dalle pagine con $fetch: un file in server/api/ e una voce in
  // site/limits.ts (docs/ANTI-ABUSO.md). In questo file non cambia nulla e le pagine restano statiche.
  //
  // ENDPOINT APERTO DAL BROWSER (link in un'email, ritorno da un servizio esterno, form HTML
  // classico): anche questo riceverebbe il 404 statico, e qui NESSUN controllo se ne accorge. O il
  // link porta a una pagina statica che chiama l'endpoint con $fetch, oppure serve il passo 2.
  //
  // COSA CAMBIA: i file statici sono gratuiti e illimitati; ogni visita a una pagina dinamica e ogni
  // chiamata a un endpoint contano nelle 100.000 richieste al giorno del Worker, che valgono per tutto
  // l'account. Finita la quota, pagine dinamiche ed endpoint non rispondono fino a mezzanotte UTC.
  // Con "none" anche ogni pagina inesistente la crea il Worker. Dettagli: docs/PAGINE-STATICHE.md
})
