// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt(
  { ignores: ['shared/types/worker-env.d.ts', '.nuxt*/**', '.output*/**', '.wrangler/**'] },
  {
    rules: {
      // La formattazione è compito di Prettier, che chiude sempre i tag vuoti (<img />)
      'vue/html-self-closing': 'off',
      // I log applicativi passano da server/utils/abuse/log.ts
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['scripts/**', 'modules/**', 'test/**', '*.config.ts'],
    rules: { 'no-console': 'off' },
  },
)
