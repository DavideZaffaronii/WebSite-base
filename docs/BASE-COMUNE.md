# Base comune e repo derivate

`web-base` è la base di `WebSite-base` (siti vetrina) e `WebApp-base` (web app). Le due derivate contengono la storia di questa repo e ne ricevono gli aggiornamenti con un merge.

**Regola:** una modifica utile a entrambe si fa **qui**, poi si porta nelle derivate. Se in una derivata serve toccare un file della base, segnalalo: probabilmente la modifica va fatta qui.

## Aggiornare una derivata

La prima volta, nella repo derivata, si collega la base come secondo remote:

```sh
git remote add base <indirizzo di web-base>
git remote set-url --push base NESSUNA    # impedisce di pubblicare per sbaglio sulla base
```

A ogni aggiornamento, con l'albero git pulito:

```sh
git fetch base
git merge base/main
yarn install
yarn lint && yarn typecheck && yarn test && yarn test:e2e
```

Se ci sono conflitti:

- in `yarn.lock`: `git checkout --theirs yarn.lock`, poi `yarn install` lo completa con le dipendenze del progetto;
- in un file (a) della tabella sotto: tieni la versione della base;
- in un file (c): tieni entrambe le parti, ognuna nel proprio blocco.

Lo stesso schema vale tra un template e un sito creato da quel template, se il sito è nato come **clone** (con il template tenuto come remote). "Use this template" di GitHub crea invece una repo senza storia, che non può ricevere aggiornamenti in questo modo.

## A chi appartiene ogni file

### (a) File della base: nelle derivate non si toccano

| Percorso                                                                                                                                                                                                                       | Contenuto                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `modules/`                                                                                                                                                                                                                     | Lettura di `site/`, controlli del build, entry del Worker, `_headers`                                               |
| `shared/` (file esistenti)                                                                                                                                                                                                     | Schemi, CSP, funzioni comuni. `shared/types/worker-env.d.ts` è generato da `yarn cf:types`                          |
| `server/worker-entry.ts`, `server/error-handler.ts`, `server/plugins/`                                                                                                                                                         | Ingresso del Worker, errori, intestazioni                                                                           |
| `server/durable/limiter.ts`                                                                                                                                                                                                    | Contatori anti-abuso                                                                                                |
| `server/utils/` (file esistenti)                                                                                                                                                                                               | Anti-abuso, email, variabili d'ambiente                                                                             |
| `server/api/{challenge,consent,contact}.post.ts`, `server/routes/_media/`                                                                                                                                                      | Endpoint della base                                                                                                 |
| `server/emails/` (file esistenti)                                                                                                                                                                                              | Testi delle email: notifica, risposta automatica, avviso di tetto                                                   |
| `app/composables/`, `app/plugins/`, `app/utils/`, `app/providers/` (file esistenti), `app/components/MediaImage.vue`                                                                                                           | Logica lato browser                                                                                                 |
| `i18n/i18n.config.ts`, `i18n/locales/*/base.json`                                                                                                                                                                              | Formati e testi della base                                                                                          |
| `scripts/`                                                                                                                                                                                                                     | Comandi `yarn …`                                                                                                    |
| `test/` (file esistenti, tranne quelli in (b) e (c))                                                                                                                                                                           | Test della base. I dati di esempio stanno in `test/fixtures/site-example/`: i test unitari non dipendono da `site/` |
| `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `.editorconfig`, `.gitattributes`, `.nvmrc`, `.yarnrc.yml`, `tsconfig*.json`, `vitest.config.ts`, `playwright.config.ts`, `lefthook.yml`, `.github/dependabot.yml` | Strumenti                                                                                                           |
| `docs/` tranne i file elencati in (c)                                                                                                                                                                                          | Documentazione della base                                                                                           |
| `README.md` dentro `app/`, `server/`, `site/`, `test/fixtures/`                                                                                                                                                                | Una riga che spiega la cartella                                                                                     |

Un progetto aggiunge **file nuovi** in tutte queste cartelle senza problemi: ad esempio `server/api/register.post.ts`, `server/emails/benvenuto.ts`, `server/durable/sessioni.ts`, `test/e2e/account.spec.ts`. I conflitti nascono solo modificando quelli esistenti.

### (b) File di progetto: fatti per essere cambiati

| Percorso                                             | Cosa ci si mette                                                                       |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `site/company.ts`, `site/site.ts`, `site/media.json` | Dati aziendali, dominio, email, immagini                                               |
| `app/assets/css/main.css`                            | Token di design: colori, font, raggi                                                   |
| `app/assets/css/consent.css`                         | Aspetto del banner dei cookie, solo con variabili CSS                                  |
| `i18n/locales/{it,en}/project.json`                  | Testi del progetto. Una chiave uguale a una di `base.json` la sostituisce              |
| `app/app.vue`, `app/error.vue`, `app/pages/`         | Pagine: homepage, errore e contatti della base sono segnaposto                         |
| `app/layouts/`, `app/components/` (file nuovi)       | Grafica                                                                                |
| `public/`                                            | Favicon, icone e font (`public/fonts/`). Nessuna altra immagine                        |
| `README.md` (quello principale)                      | Va riscritto dalla derivata                                                            |
| `test/e2e/placeholder-pages.spec.ts`                 | Test di homepage, menu e pagina di errore segnaposto: si riscrivono con le pagine vere |
| `test/e2e/project-setup.ts`                          | Aggiunte ai test e2e: variabili, finti servizi, preparazione dei dati                  |

### (c) File misti: la base li aggiorna, il progetto li estende

Aggiungi **solo nel punto indicato**: tenere le aggiunte in un blocco a parte evita quasi tutti i conflitti.

| File                                    | Dove aggiungere                                                                                                                                                                                                                                                |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wrangler.jsonc`                        | Sotto "Aggiunte del progetto", **in tutti e tre i blocchi** (locale, `production`, `preview`): i binding non si ereditano. Nuovi elementi di un elenco esistente (es. un secondo bucket): in fondo all'elenco. Nuove classi Durable Object: anche in `exports` |
| `nuxt.config.ts`                        | In fondo, sotto "Aggiunte del progetto" (`routeRules`, opzioni di altri moduli). Nuovi moduli: in fondo a `modules`. Route da prerenderizzare: in `nitro.prerender`                                                                                            |
| `package.json`                          | Dipendenze in ordine alfabetico, script in fondo                                                                                                                                                                                                               |
| `site/cookies.ts`                       | Sotto "Cookie del progetto"                                                                                                                                                                                                                                    |
| `site/limits.ts`                        | Quote sotto "Quote del progetto"; blocchi in `lockouts`; endpoint in `request.endpoints`; scopi in `altcha.purposes`; classi di email in `email.ceilings`                                                                                                      |
| `site/env.ts`                           | Segreti e variabili del progetto, con il loro schema Zod. In `publicVars` le variabili pubbliche con un nome da segreto                                                                                                                                        |
| `site/security.ts`                      | I domini dei servizi esterni **non** vanno qui ma in `site/site.ts`. Si modifica solo per cambiare una regola di fondo                                                                                                                                         |
| `.dev.vars.example`, `.env.example`     | In fondo, sotto "Segreti del progetto"                                                                                                                                                                                                                         |
| `.gitleaks.toml`                        | Nuove regole in fondo                                                                                                                                                                                                                                          |
| `.github/workflows/ci.yml`              | Passi del progetto dove indicato dal commento "Passi del progetto". **In un sito vero togli `ALLOW_EXAMPLE_DATA`** dal passo "Build": nasconderebbe pagine legali o dominio delle immagini mancanti                                                            |
| `.gitignore`                            | In fondo                                                                                                                                                                                                                                                       |
| `.claude/settings.json`                 | Nuovi divieti in fondo a `permissions.deny`. Non togliere quelli presenti                                                                                                                                                                                      |
| `test/e2e/contact.spec.ts`              | Se il form del progetto ha etichette o struttura diverse si adattano **solo** i selettori, mai ciò che il test verifica                                                                                                                                        |
| `docs/SEGRETI.md`                       | In fondo, "Segreti del progetto"                                                                                                                                                                                                                               |
| `docs/CHECKLIST-LEGALE.md`              | In fondo, "Righe del progetto"                                                                                                                                                                                                                                 |
| `docs/DEPLOY.md`                        | In fondo, "Passi del progetto"                                                                                                                                                                                                                                 |
| `docs/legal-templates/{it,en}/privacy/` | Un **file nuovo** per ogni sezione, con il numero libero giusto (es. `45-account.md`)                                                                                                                                                                          |
| `AGENTS.md`                             | In fondo, "Regole del progetto"                                                                                                                                                                                                                                |

## Punti di estensione

Come aggiungere le cose più comuni senza toccare i file della base:

| Serve…                                                                   | Come                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Un endpoint protetto                                                     | Nuovo file in `server/api/` con `defineProtectedHandler`, quote in `site/limits.ts` → [ANTI-ABUSO.md](ANTI-ABUSO.md)                                                                                                                                                                                                                                                             |
| ALTCHA su un altro endpoint                                              | Nome in `altcha.purposes`, `useAltcha('<nome>')` nel browser, `guard.enforceAltcha()` sul server                                                                                                                                                                                                                                                                                 |
| Un webhook autenticato con un segreto                                    | Esenzione esplicita `origin: { exempt: true, reason: '…' }` in `site/limits.ts`                                                                                                                                                                                                                                                                                                  |
| Un template email                                                        | Nuovo file in `server/emails/` → [EMAIL.md](EMAIL.md)                                                                                                                                                                                                                                                                                                                            |
| Un segreto                                                               | `site/env.ts` → [SEGRETI.md](SEGRETI.md)                                                                                                                                                                                                                                                                                                                                         |
| Un cookie o un servizio esterno                                          | `site/cookies.ts` e `site/site.ts` → [COOKIE.md](COOKIE.md)                                                                                                                                                                                                                                                                                                                      |
| Una pagina legale in più (es. termini)                                   | Voce in `legalPages` di `site/site.ts`: il build si blocca finché la pagina non esiste                                                                                                                                                                                                                                                                                           |
| Un Durable Object                                                        | Nuovo file in `server/durable/` (viene esportato da solo), più `exports` e binding in `wrangler.jsonc`                                                                                                                                                                                                                                                                           |
| Un secondo bucket, D1, Cron Trigger                                      | `wrangler.jsonc`, poi `yarn cf:types`                                                                                                                                                                                                                                                                                                                                            |
| Pagine prerenderizzate                                                   | `nitro.prerender` o `routeRules` in `nuxt.config.ts`                                                                                                                                                                                                                                                                                                                             |
| Un'intestazione diversa su una pagina o un file                          | `Referrer-Policy` e `Content-Security-Policy` impostate da una route (`setResponseHeader`) o in `routeRules` valgono al posto di quelle di `site/security.ts`, tranne negli errori. Vale anche per le risposte di un `proxy`: controlla cosa arriva dall'altro server. Es. `no-referrer` sulle pagine con un token, `default-src 'none'; sandbox` sui file caricati dagli utenti |
| Una variabile pubblica come `APPLE_KEY_ID`                               | `wrangler.jsonc`, più il nome in `publicVars` di `site/env.ts`                                                                                                                                                                                                                                                                                                                   |
| Un form HTML classico (urlencoded)                                       | `readForm(schema)` → [ANTI-ABUSO.md](ANTI-ABUSO.md#form-classici-e-altri-formati)                                                                                                                                                                                                                                                                                                |
| Un finto servizio, una variabile o dati (es. migrazioni D1) nei test e2e | `test/e2e/project-setup.ts`, tipi in `scripts/lib/e2e-setup.ts`. Le variabili `TEST_*` sono rifiutate in anteprima e produzione, anche quelle del progetto                                                                                                                                                                                                                       |

## La pagina `/`

`/` non ha contenuto: porta a `/it` o `/en`. La lingua del browser conta solo al primo accesso, poi vale quella ricordata nel cookie `i18n_locale`. Chi risponde si sceglie con `rootPage` in `site/site.ts`; i test verificano entrambe le modalità.

|                      | `rootPage: 'worker'` (default)               | `rootPage: 'static'`                                     |
| -------------------- | -------------------------------------------- | -------------------------------------------------------- |
| Chi risponde         | Il Worker, con un redirect `302`             | Un file statico, con un piccolo script che cambia pagina |
| Costo                | Una richiesta al Worker (quota giornaliera)  | Nessuno: i file statici sono gratuiti e illimitati       |
| Se la quota è finita | `/` non risponde                             | `/` continua a funzionare                                |
| Senza JavaScript     | Funziona, con la lingua giusta               | Va alla lingua di default                                |
| Adatta a             | Web app, siti con pagine generate dal Worker | Siti tutti prerenderizzati                               |

## Soluzioni tecniche da conoscere

### Durable Object nello stesso Worker

Nitro 2, usato da Nuxt 4, non ha un modo ufficiale per esportare una classe Durable Object dal Worker. `modules/worker/index.ts` sostituisce quindi il punto d'ingresso generato da Nitro con `server/worker-entry.ts`, che ripete l'handler originale ed esporta le classi di `server/durable/`.

- È una tecnica **non ufficiale**, isolata in quel modulo e attiva solo nel build per Cloudflare (non in sviluppo né durante il prerender).
- Il build **si ferma** se una classe non risulta esportata; lo verificano anche un test unitario e uno sull'output compilato.
- Con Nuxt 5 / Nitro 3 è previsto un file `server.ts` in cui esportarle direttamente: a quel punto il modulo si semplifica.
- `wrangler.jsonc` usa il blocco `exports`, oggi consigliato da Cloudflare al posto di `migrations`. Dopo il primo deploy non si può tornare indietro.

### Dati dei contatori nella UE

I Durable Object si creano con giurisdizione UE (`quotaStore.jurisdiction: 'eu'` in `site/limits.ts`). In locale non è supportata: `workerd` risponde `Jurisdiction restrictions are not implemented in workerd.`, perciò con `APP_ENV=development` si salta. Di conseguenza **il primo vero collaudo è l'invio di prova dopo il deploy**: cosa fare se non funziona è in [DEPLOY.md](DEPLOY.md#9-invio-di-prova).

### `wrangler.jsonc` scritto a mano

La configurazione che Nitro sa generare non ammette ambienti (`--env production`). Il file resta quindi statico e `yarn lint` controlla che nomi, domini e limiti coincidano con `site/`.

### `resolutions` in `package.json`

Forzano la versione di una dipendenza indiretta. Ognuna va giustificata qui e tolta appena possibile.

| Voce                           | Motivo                                                                                                                                                                                                                                                                        | Quando toglierla                                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `@mapbox/node-pre-gyp/tar` 8.x | La versione richiesta (7.x) ha vulnerabilità di severità alta segnalate da `yarn npm audit`. Catena: `nitropack` → `@vercel/nft` → `@mapbox/node-pre-gyp` → `tar`. Il pacchetto usa `tar` solo nei comandi per installare e pubblicare moduli nativi, che il build non esegue | Quando `yarn why tar` mostra che `@mapbox/node-pre-gyp` richiede già una versione corretta, o non c'è più |

### `@cloudflare/workers-types`

`yarn cf:types` genera i tipi dei binding ma non quelli del runtime (`--include-runtime=false`). I tipi completi del runtime dichiarano infatti un `Element` globale che si fonde con quello del browser e fa fallire il controllo dei tipi nei componenti Vue. Il pacchetto permette di importare solo i tipi che servono, dove servono.

### Nessuno script di installazione

`enableScripts: false` in `.yarnrc.yml`: nessun pacchetto esegue codice durante `yarn install`. Quelli che ne avrebbero uno sono in `dependenciesMeta` con `built: false` e funzionano comunque. Per abilitarne uno: `built: true`, scrivendo qui il motivo. Inoltre `npmMinimalAgeGate: 3d` rifiuta le versioni pubblicate da meno di tre giorni.
