import tailwindcss from '@tailwindcss/vite'

export default defineNuxtConfig({
  modules: ['@nuxt/eslint'],
  css: ['~/assets/css/main.css'],
  features: { inlineStyles: false },
  compatibilityDate: '2026-12-01',
  vite: { plugins: [tailwindcss()] },
  telemetry: false,
  typescript: { strict: true, typeCheck: 'build' },
})
