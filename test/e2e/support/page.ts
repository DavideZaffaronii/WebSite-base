/**
 * Attese legate allo stato della pagina. `page.goto()` finisce con l'evento `load`, ma Vue si attiva
 * dopo: su un computer lento passano secondi, e un test che agisce subito prova un'altra pagina.
 */
import type { Page } from '@playwright/test'
import { expect } from './fixtures.ts'

interface NuxtWindow {
  useNuxtApp?: () => {
    isHydrating?: boolean
    $router: { push: (path: string) => Promise<unknown> }
  }
}

/**
 * Attende che Vue sia attivo e che sia partito anche ciò che Nuxt rimanda a dopo (`onNuxtReady`).
 * Da sola `networkidle` non basta: può scattare nella pausa che precede l'idratazione.
 */
export async function waitForHydration(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as NuxtWindow).useNuxtApp?.().isHydrating ?? true),
    )
    .toBe(false)
  // onNuxtReady usa la stessa coda: chi si mette in fila adesso passa dopo
  await page.evaluate(() => new Promise<void>((resolve) => requestIdleCallback(() => resolve())))
}

/**
 * Cambia pagina senza ricaricarla, come fa un link del sito. I link della homepage e del menu li decide
 * ogni progetto: un test della base non può contare su uno in particolare.
 */
export async function navigate(page: Page, path: string): Promise<void> {
  await waitForHydration(page)
  await page.evaluate(
    (target) => (window as unknown as NuxtWindow).useNuxtApp!().$router.push(target),
    path,
  )
  await expect(page).toHaveURL(path)
}
