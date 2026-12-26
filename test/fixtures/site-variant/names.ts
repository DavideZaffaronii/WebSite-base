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

/** Ciò che scriverebbe chi riesce a mettere HTML in una pagina: se parte, `window.e2eInjected` esiste */
export const INJECTED_CODE = 'window.e2eInjected = true'
export const INJECTED_SCRIPT = `<script>${INJECTED_CODE}</script>`

/** Pagine di prova, uguali in ogni lingua a parte il prefisso (`/it/e2e-fixture-spa`) */
export const FIXTURE_PAGES = {
  spa: 'e2e-fixture-spa',
  spaStatic: 'e2e-fixture-spa-static',
  injected: 'e2e-fixture-injected',
  injectedStatic: 'e2e-fixture-injected-static',
} as const

/**
 * Pagine con un segnaposto dei testi legali, una prerenderizzata e una resa dal Worker. Esistono solo
 * nel build che test/unit/site/build-block.test.ts chiede con `FIXTURE_PLACEHOLDERS`: nei test e2e no
 */
export const FIXTURE_PLACEHOLDERS = {
  static: 'e2e-fixture-placeholder-static',
  worker: 'e2e-fixture-placeholder',
} as const

/** Regola `swr` su un indirizzo che non esiste: serve solo a guardare cosa finisce nel pacchetto */
export const FIXTURE_CACHED = '/it/e2e-fixture-cached'

/** Risposte del Worker con e senza un `Cache-Control` dichiarato: esempi di docs/BASE-COMUNE.md */
export const FIXTURE_CACHE = {
  /** Pagina di prova dichiarata uguale per tutti */
  page: `/en/${FIXTURE_PAGES.spa}`,
  moved: '/it/e2e-fixture-moved',
  movedCached: '/it/e2e-fixture-moved-cached',
  /** Pagina e redirect scritti da un gestore: del Worker anche in un progetto tutto statico */
  workerPage: '/e2e-fixture-worker-page',
  workerMoved: '/e2e-fixture-worker-moved',
  /** Una risposta che non è una pagina, fuori da `/api/` */
  file: '/e2e-fixture-file.txt',
  declared: 'public, max-age=300',
} as const

/** Errore del server provocato da server-error.spec.ts, l'unico che logs.spec.ts ammette per la base */
export const FIXTURE_FAULT = {
  path: '/e2e-fixture-fault',
  header: 'x-e2e-fixture-fault',
  /** Nome dell'errore: nei log è il campo `type` */
  type: 'E2eFixtureFault',
  message: 'e2e-fixture-dettaglio-interno',
  /** Una richiesta, quindi una riga di log, per ognuno */
  accepts: ['application/json', 'text/html'],
} as const

/** Percorso con un limite di raffiche sulle letture. Non esiste: finché il limite non scatta è un 404 */
export const FIXTURE_READS = '/api/e2e-fixture-reads'

/** Gruppo di pagine con un limite sulle letture (`request.pages`), dichiarato senza la lingua */
export const FIXTURE_LIMITED = {
  group: 'e2e-fixture',
  root: '/e2e-fixture-limited',
  /** Resa dal Worker, in ogni lingua (`/it/e2e-fixture-limited`) */
  page: 'e2e-fixture-limited',
  /** Senza SSR, in ogni lingua */
  spa: 'e2e-fixture-limited/spa',
  /** Scritta da un gestore, senza lingua: del Worker anche in un progetto tutto statico */
  worker: '/e2e-fixture-limited/worker',
  /** Endpoint dichiarato sotto lo stesso percorso. Non esiste: una scrittura che arriva a Nuxt è un 404 */
  endpoint: '/e2e-fixture-limited/invio',
} as const
