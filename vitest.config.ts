import { resolve } from 'node:path'
import { defineVitestProject } from '@nuxt/test-utils/config'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    allowOnly: false,
    projects: [
      {
        // Nel Worker questi moduli li crea modules/site/; qui si usa la configurazione di esempio
        resolve: {
          alias: {
            '#site-server': resolve('test/helpers/site-server.ts'),
            '#disposable-domains': resolve('test/helpers/disposable-domains.ts'),
            '#site': resolve('site'),
          },
        },
        test: { name: 'unit', include: ['test/unit/**/*.test.ts'], environment: 'node' },
      },
      // Controlli sul build già fatto: li esegue solo `yarn test:e2e`
      { test: { name: 'output', include: ['test/output/**/*.test.ts'], environment: 'node' } },
      await defineVitestProject({
        test: {
          name: 'nuxt',
          include: ['test/nuxt/**/*.test.ts'],
          environment: 'nuxt',
          environmentOptions: { nuxt: { domEnvironment: 'happy-dom' } },
        },
      }),
    ],
  },
})
