# Regole per chi sviluppa su questa base

Valgono per persone e agenti AI, in questa repo e in quelle derivate. Cosa contiene la base e cosa si può modificare: [docs/BASE-COMUNE.md](docs/BASE-COMUNE.md).

## Regole che non cambiano

1. **Dati aziendali solo da `site/`**, letti con `useCompany()` e `useSite()`. Mai ragione sociale, P.IVA, indirizzi, email o telefoni scritti nelle pagine.
2. **Nessuno script, font, mappa, video o iframe di terze parti** senza consenso e registro: `site/cookies.ts`, `thirdPartyServices` in `site/site.ts` e caricamento con `useConsentScript()` → [docs/COOKIE.md](docs/COOKIE.md). Non allargare la CSP per far funzionare qualcosa.
3. **Font solo locali**, in `public/fonts/`. Nessun CDN.
4. **Immagini solo su R2** con `yarn media:sync`, mai nel repository → [docs/IMMAGINI.md](docs/IMMAGINI.md). Si mostrano **solo con `<MediaImage>`**, che usa @nuxt/image e aggiunge `alt`, dimensioni e formati. Non usare `<NuxtPicture>`: scrive un `onerror` inline che viola la CSP.
5. **Il form di contatto usa sempre `useContactForm()`** e l'endpoint `/api/contact`. La grafica è libera, la logica non si duplica → [docs/FORM-CONTATTO.md](docs/FORM-CONTATTO.md).
6. **Ogni endpoint che invia email o è esposto ai bot** passa da `defineProtectedHandler`, con i limiti in `site/limits.ts` e test su limiti, ALTCHA e servizio non disponibile → [docs/ANTI-ABUSO.md](docs/ANTI-ABUSO.md).
7. **Mobile-first**: si parte dallo schermo piccolo, tocchi di almeno 44px, testo di almeno 16px → [docs/MOBILE.md](docs/MOBILE.md).
8. **Testi sempre in italiano e inglese**, in `i18n/locales/{it,en}/project.json`. Mai testo fisso nei componenti.
9. **Niente JavaScript inline, `eval` o `v-html` con dati esterni**: la CSP li blocca, ed è voluto.
10. **Non modificare i file della base in una repo derivata.** Se serve, segnalalo: probabilmente la modifica va fatta in `web-base`.

## Segreti

Regole complete e procedura in caso di esposizione: [docs/SEGRETI.md](docs/SEGRETI.md).

- Mai un segreto in file committati, `wrangler.jsonc`, codice, log, test o **chat**.
- In locale solo `.dev.vars`, generato da `yarn setup:dev`, e `.env`, creato a mano da chi ne ha bisogno (nella base, per pubblicare le immagini). Git li ignora entrambi. In produzione `wrangler secret put`, **sempre con `--env`**.
- Un agente non legge, non stampa e non chiede mai il valore di un segreto. Quando ne serve uno si ferma e dà il comando con cui il titolare lo inserisce da solo.
- Un segreto nuovo segue **tutti** i passi di [docs/SEGRETI.md](docs/SEGRETI.md#aggiungere-un-segreto): oltre a `site/env.ts`, `wrangler.jsonc` e alla tabella, `.dev.vars.example` e i valori finti per i test. Sul server si legge con le funzioni di `server/utils/env.ts`, mai da `runtimeConfig.public`.
- Se vedi un segreto esposto, fermati e dillo subito.

## Come si lavora

- Codice, variabili e commit in **inglese**; documentazione e commenti in **italiano**. I commenti spiegano il perché.
- Commit piccoli, con Conventional Commits. Mai `--no-verify`, e mai saltare il controllo dei tipi che parte al push: se fallisce, si corregge.
- Prima di ogni commit: `yarn lint`, `yarn typecheck`, `yarn test`. Prima di consegnare anche `yarn test:e2e`.
- Mai indebolire, saltare o togliere un test per farlo passare. Se qualcosa non funziona, scrivilo.
- Una dipendenza nuova va giustificata: licenza libera, mantenuta, senza script di installazione.
- **Prima di usare una libreria controlla la documentazione della versione installata** (Context7, skill `documentation-lookup` o sito ufficiale), non la memoria: qui cambiano spesso Nuxt, Nitro, Wrangler, i18n, vanilla-cookieconsent, ALTCHA, Brevo e Cloudflare. Se contraddice una decisione del progetto, fermati e proponi l'alternativa più vicina.

### Lavori lunghi (una repo nuova, una funzione che tocca molte parti)

1. **Checkpoint prima di installare dipendenze**: mostra la struttura delle cartelle e l'elenco delle dipendenze con versione, licenza e motivo. Aspetta l'OK.
2. **Lavora per fasi.** Ogni fase finisce con i test verdi e un commit.
3. **Tieni aggiornato `docs/STATO-LAVORI.md`**: fasi fatte e da fare, decisioni minori, problemi aperti. Serve a riprendere se la sessione si interrompe. Si elimina con l'ultimo commit.
4. **Chiudi con un riepilogo**: esito reale di ogni comando, cosa non funziona o non si è potuto verificare, decisioni minori, dipendenze aggiunte, cosa deve fare il titolare a mano.

## Quando fermarsi e chiedere

Un agente si ferma **prima** di andare avanti quando serve:

- creare un account o accedere a un servizio (GitHub, Cloudflare, Brevo…);
- inserire credenziali, token, chiavi o password;
- installare qualcosa sul computer;
- creare una repo remota, fare push o deploy, cambiare impostazioni su GitHub o Cloudflare;
- una decisione che dipende dall'attività del titolare, che ha un costo o che contraddice quelle già prese;
- risolvere un errore che non può risolvere da solo.

Usa questo formato:

> **🛑 Serve il tuo intervento**
> **Cosa:** cosa fare, in una frase
> **Perché:** a cosa serve
> **Come:** passi numerati e precisi, per chi lo fa per la prima volta. Se riguarda un segreto, il comando lo fa inserire direttamente dove serve, senza mostrarlo e senza passare dalla chat
> **Quando hai finito:** cosa rispondere (mai il valore di un segreto: al massimo "fatto")

Poi **aspetta la risposta**. Una richiesta alla volta. Non inventare dati, non creare account, non fare push o deploy senza un OK.

## Quando non fermarsi

Tutto ciò che è già deciso qui o nella documentazione, e i dettagli tecnici coerenti con queste decisioni, si fanno senza chiedere. Le scelte minori si riportano nel riepilogo finale.

## Skill e agenti da usare

All'inizio controlla quali sono disponibili (possono avere il prefisso `ecc:`). Se una manca, prosegui senza e dillo nel riepilogo: non installare nulla.

**Priorità in caso di conflitto:** decisioni del progetto → `AGENTS.md` → skill. Le skill danno metodo e controlli, non cambiano le decisioni prese:

- **non usare skill di design** (`impeccable`, `ui-ux-pro-max`, `design-frontend:*` e simili) per creare grafica che nessuno ha chiesto;
- non introdurre dipendenze, pattern o soglie solo perché una skill li suggerisce. Se segnala un problema reale, riportalo.

| Quando                       | Skill / agente                                                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Prima di usare una libreria  | skill `search-first`, `documentation-lookup` (o Context7)                                                                        |
| Codice Nuxt, Vue, TypeScript | skill `nuxt4-patterns`, `vue-patterns`, `typescript-patterns`, `error-handling`                                                  |
| Endpoint del server          | skill `api-design`, `security-review`                                                                                            |
| Test                         | skill `tdd-workflow` per la logica, `e2e-testing` per Playwright                                                                 |
| Pagine e form                | skill `accessibility`, `frontend-a11y`; per il mobile [docs/MOBILE.md](docs/MOBILE.md)                                           |
| Traduzioni                   | skill `i18n-sync`                                                                                                                |
| Sitemap, robots, hreflang    | skill `seo`                                                                                                                      |
| Cloudflare, CI, deploy       | skill `deployment-patterns`                                                                                                      |
| Fine di ogni fase            | skill `verification-loop`                                                                                                        |
| Prima di consegnare          | agenti `security-reviewer`, `vue-reviewer`, `typescript-reviewer`, `a11y-architect`; riporta ciò che non correggi, con il motivo |

## Regole del progetto

<!-- Le repo derivate aggiungono qui le proprie regole, senza modificare quelle sopra. -->

### Sito vetrina

Questa repo è il template dei siti vetrina: tutte le pagine sono file statici, il Worker serve solo agli endpoint. Come funziona e perché: [docs/PAGINE-STATICHE.md](docs/PAGINE-STATICHE.md). Creare un sito: [docs/NUOVO-SITO.md](docs/NUOVO-SITO.md). Quali file del template un sito può cambiare, e dove: [docs/FILE-DEL-TEMPLATE.md](docs/FILE-DEL-TEMPLATE.md).

1. **Ogni pagina deve essere prerenderizzabile**: nulla che dipenda da chi visita, dall'ora o da un parametro dopo `?` durante il rendering. Ciò che cambia si calcola nel browser, in `onMounted()`.
2. **Ogni pagina esiste in italiano e in inglese**, con i due percorsi in `definePageMeta({ i18n: { paths: { it, en } } })`, `title` e `description` propri.
3. **Non rendere dinamica una pagina senza un motivo**, e mai da soli: ha un costo (quota del Worker) e richiede `"not_found_handling": "none"` in `wrangler.jsonc`. È una decisione del titolare.
4. **Un endpoint che il browser deve aprire** (link in un'email, ritorno da un servizio esterno, form HTML classico) con la configurazione attuale riceve il 404 statico, e **il build non se ne accorge**. Si fa con una pagina statica che lo chiama con `$fetch`; altrimenti vale la regola 3. Sempre con un test e2e che apre il link con `page.goto` → [docs/PAGINE-STATICHE.md](docs/PAGINE-STATICHE.md#aggiungere-un-endpoint).
5. **La pagina di errore prende i testi da `useErrorPage()`** e mostra tutte le `versions`. Mai `useI18n()` in `app/error.vue`: la lingua cambierebbe dopo il caricamento.
6. **I redirect** vanno in `routeRules` o in `public/_redirects`, non in un middleware del server: li esegue Cloudflare, senza Worker. Un vecchio indirizzo in `.php` o di WordPress lo blocca prima la regola WAF contro i bot, che è nella dashboard e nessun test vede: dillo al titolare → [docs/PAGINE-STATICHE.md](docs/PAGINE-STATICHE.md#redirect).
7. **Non cambiare `assets` in `wrangler.jsonc`** senza aggiornare `docs/PAGINE-STATICHE.md` e i test che la descrivono (`test/output/routing.test.ts`).
