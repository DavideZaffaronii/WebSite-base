import { defineConfig, devices } from '@playwright/test'
import { localUrl, ports } from './scripts/lib/e2e-ports.ts'

// Si esegue con `yarn test:e2e`, che avvia anche i server
export default defineConfig({
  testDir: 'test/e2e',
  outputDir: '.wrangler/e2e/results',
  forbidOnly: true,
  // I contatori anti-abuso sono condivisi: un test alla volta, sempre nello stesso ordine
  workers: 1,
  retries: 0,
  // Le attese dei test finiscono quando la pagina arriva allo stato giusto: qui il tempo dipende solo
  // dalla CPU, e un computer carico può fermarsi del tutto per mezzo minuto (visto succedere: 21
  // secondi per una verifica che ne richiede meno di 1). Questi limiti fermano solo un test bloccato;
  // un comportamento sbagliato fallisce comunque, più tardi
  timeout: 180_000,
  expect: { timeout: 60_000 },
  reporter: [['list']],
  use: { baseURL: localUrl(ports.main), locale: 'it-IT', trace: 'retain-on-failure' },
  projects: [
    // Solo richieste HTTP, senza browser
    { name: 'api', testMatch: /\/api\/.*\.spec\.ts/ },
    {
      name: 'desktop',
      testIgnore: /\/api\/|logs\.spec/,
      use: { ...devices['Desktop Chrome'], locale: 'it-IT' },
    },
    {
      name: 'mobile',
      testIgnore: /\/api\/|logs\.spec/,
      use: { ...devices['Pixel 7'], locale: 'it-IT' },
    },
    // Per ultimo: controlla i log prodotti da tutti gli altri test
    { name: 'logs', testMatch: /logs\.spec\.ts/, dependencies: ['api', 'desktop', 'mobile'] },
  ],
})
