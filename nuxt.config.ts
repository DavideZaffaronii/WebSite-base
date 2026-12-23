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
})
