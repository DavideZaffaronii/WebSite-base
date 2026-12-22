// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt(
  { ignores: ['shared/types/worker-env.d.ts', '.nuxt*/**', '.output*/**', '.wrangler/**'] },
  {
    rules: {
      // La formattazione è compito di Prettier, che chiude sempre i tag vuoti (<img />)
      'vue/html-self-closing': 'off',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    // Un solo punto d'uscita per i log. Tutto ciò che il Worker scrive con `console` finisce nei
    // log di Cloudflare, anche il codice di app/ quando la pagina è renderizzata sul server: qui si
    // scrive solo con `logEvent()` (server/utils/abuse/log.ts), che fa passare i soli nomi e campi
    // ammessi. Un progetto dichiara i propri eventi in site/log-events.ts
    // (docs/ANTI-ABUSO.md, "Registrare eventi del progetto").
    // Un'eccezione vera si dichiara sulla riga, con il motivo dopo i due trattini:
    //   // eslint-disable-next-line no-console -- <perché non può passare da logEvent>
    files: ['server/**', 'app/**', 'shared/**'],
    // Le opzioni vuote vanno scritte: con la sola severità resterebbero quelle della regola sopra
    rules: { 'no-console': ['error', {}] },
  },
  {
    // Strumenti di sviluppo: scrivono sul terminale di chi li lancia
    files: ['scripts/**', 'modules/**', 'test/**', '*.config.ts'],
    rules: { 'no-console': 'off' },
  },
)
