Configurazione alternativa usata solo dai test e2e (variabile `SITE_DIR`): attiva ciò che nella base è spento, cioè banner dei cookie, risposta automatica, `/` statica e un tetto giornaliero basso.

Si somma a quella del progetto (`site/`), quindi deve restare valida qualunque cosa il progetto dichiari: nomi riservati in `names.ts`, elenchi estesi e mai sostituiti. Lo verifica `test/unit/site/fixtures.test.ts`.

`module.ts` aggiunge le pagine di `pages/`: senza SSR (`ssr: false`) e con uno script iniettato, rese dal Worker e statiche. Servono a `test/e2e/csp.spec.ts`: gli script del framework devono partire, quello iniettato no.
