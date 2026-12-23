/**
 * Nomi riservati ai test. La configurazione di prova si somma a quella del progetto: con un nome
 * verosimile (es. `_stats_*`) un progetto che usa lo stesso fermerebbe il build dei test.
 * `.test` è un dominio che non può esistere (RFC 2606).
 */
export const FIXTURE_COOKIE = {
  name: '__e2e_fixture_*',
  /** Uno dei cookie veri che il nome qui sopra comprende */
  example: '__e2e_fixture_visita',
  purpose: { it: 'Serve ai test e2e.', en: 'Used by the e2e tests.' },
} as const

export const FIXTURE_SERVICE = {
  id: 'e2e-fixture',
  origin: 'https://e2e-fixture.test',
} as const
