Configurazione alternativa usata solo dai test e2e (variabile `SITE_DIR`): attiva ciò che nella base è spento, cioè banner dei cookie, risposta automatica, `/` statica e un tetto giornaliero basso.

Si somma a quella del progetto (`site/`), quindi deve restare valida qualunque cosa il progetto dichiari: nomi riservati in `names.ts`, elenchi estesi e mai sostituiti. Lo verifica `test/unit/site/fixtures.test.ts`.

`module.ts` aggiunge ciò che avrebbe un progetto vero:

- `components/`: menu e piè di pagina con un secondo form su ogni pagina, anche su quella di errore. Il progetto `variant` di `playwright.config.ts` ripete qui `pages.spec.ts` e i test del form che non inviano email: se uno presume lo stato della base, fallisce.
- `pages/`: pagine senza SSR (`ssr: false`) e con uno script iniettato, rese dal Worker e statiche. Servono a `test/e2e/csp.spec.ts`: gli script del framework devono partire, quello iniettato no. Quelle rese dal Worker in un sito tutto statico diventano file anche loro, e i test valgono lo stesso. Si saltano in un caso solo: la pagina resta del Worker ma Cloudflare non gli passa quelle aperte nel browser (`not_found_handling` diverso da `none` in `wrangler.jsonc`).
- `worker-page.ts`: una pagina e un redirect scritti da un gestore, che restano del Worker in ogni progetto. Servono a `test/e2e/api/headers.spec.ts` per pretendere `no-store` anche dove tutte le altre pagine sono file.
- Le pagine sotto `/e2e-fixture-limited` (`FIXTURE_LIMITED` in `names.ts`) formano un gruppo di `request.pages`: con SSR, senza, e una scritta da un gestore. Servono a `test/e2e/api/abuse.spec.ts` per provare che il limite sulle letture conta insieme tutte le lingue, e a `test/e2e/limited-page.spec.ts` per ciò che vede il browser oltre il limite.
