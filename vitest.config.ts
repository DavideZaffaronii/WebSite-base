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
          // Molti test risolvono vere prove ALTCHA, elaborano immagini o lanciano processi figli
          // (`nuxt build`, gli script): è solo calcolo, senza attese né gare. La durata dipende da
          // quanta CPU lasciano gli altri file: 2 secondi diventano 30 su un computer lento e
          // carico. Il tempo massimo serve solo a fermare un test bloccato
          testTimeout: 180_000,
          hookTimeout: 180_000,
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
          // Come sopra. L'avvio di Nuxt avviene in un `beforeAll` di @nuxt/test-utils: è il passo più
          // lungo e ha un limite a parte, di soli 10 secondi se non si indica
          testTimeout: 60_000,
          hookTimeout: 180_000,
        },
      }),
    ],
  },
})
