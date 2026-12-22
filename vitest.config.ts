import { resolve } from 'node:path'
import { defineVitestProject } from '@nuxt/test-utils/config'
import { defineConfig } from 'vitest/config'

// Anche i componenti si provano con la configurazione fissa, non con i dati del progetto in site/
process.env.SITE_DIR = 'test/fixtures/site-example'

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
            // Ingresso generato da Nitro e classi Durable Object: servono a server/worker-entry.ts
            '#preset-entry': resolve('test/helpers/preset-entry.ts'),
            '#durable-objects': resolve('test/helpers/durable-objects.ts'),
            '#site': resolve('site'),
          },
        },
        test: {
          name: 'unit',
          include: ['test/unit/**/*.test.ts'],
          environment: 'node',
          // Molti test risolvono vere prove ALTCHA: è calcolo, non attesa, e su un computer carico o
          // in CI supera i 5 secondi predefiniti
          testTimeout: 30_000,
        },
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
