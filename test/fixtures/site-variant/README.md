Configurazione alternativa usata solo dai test e2e (variabile `SITE_DIR`): attiva ciò che nella base è spento, cioè banner dei cookie, risposta automatica, `/` statica e un tetto giornaliero basso.

Si somma a quella del progetto (`site/`), quindi deve restare valida qualunque cosa il progetto dichiari: nomi riservati in `names.ts`, elenchi estesi e mai sostituiti. Lo verifica `test/unit/site/fixtures.test.ts`.

`module.ts` aggiunge ciò che avrebbe un progetto vero:

- `components/`: menu e piè di pagina con un secondo form su ogni pagina, anche su quella di errore. Il progetto `variant` di `playwright.config.ts` ripete qui `pages.spec.ts` e i test del form che non inviano email: se uno presume lo stato della base, fallisce.
- `pages/`: pagine senza SSR (`ssr: false`) e con uno script iniettato, rese dal Worker e statiche. Servono a `test/e2e/csp.spec.ts`: gli script del framework devono partire, quello iniettato no. In un sito tutto statico (`not_found_handling` diverso da `none` in `wrangler.jsonc`) Cloudflare non passa al Worker le pagine aperte nel browser: i due test sulle pagine rese dal Worker si saltano, restano quelli sulle statiche.
