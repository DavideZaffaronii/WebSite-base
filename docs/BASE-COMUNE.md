# Base comune e repo derivate

`web-base` è la base di `WebSite-base` (siti vetrina) e `WebApp-base` (web app). Le due derivate contengono la storia di questa repo e ne ricevono gli aggiornamenti con un merge.

**Regola:** una modifica utile a entrambe si fa **qui**, poi si porta nelle derivate. Se in una derivata serve toccare un file della base, segnalalo: probabilmente la modifica va fatta qui.

## Aggiornare una derivata

La prima volta, nella repo derivata, si collega la base come secondo remote:

```sh
git remote add base <indirizzo di web-base>
git remote set-url --push base NESSUNA
```

Il secondo comando impedisce di pubblicare per sbaglio sulla base.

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
- in un file (b): tieni la versione del progetto (`git checkout --ours <file>`);
- in un file (c): tieni entrambe le parti, ognuna nel proprio blocco.

Lo stesso schema vale tra un template e un sito creato da quel template, se il sito è nato come **clone** (con il template tenuto come remote). "Use this template" di GitHub crea invece una repo senza storia, che non può ricevere aggiornamenti in questo modo.

### Un template e i progetti che ne nascono

Un progetto eredita dal template tutto `wrangler.jsonc`, compresi i valori che indicano una risorsa per numero o per nome in tutto l'account Cloudflare. Se li tiene, il deploy riesce lo stesso e due siti si trovano a condividere qualcosa: con lo stesso `namespace_id` i contatori delle raffiche, con lo stesso bucket le immagini, con lo stesso database i dati.

I valori della base sono già rifiutati, in un template come in un progetto, da `yarn lint` e da `yarn build`: i nomi dei Worker (`web-base…`), i bucket (`web-base-media…`) e i `namespace_id` (1000–1002). Il dominio di esempio no: finisce in `.example`, che non esiste, e un deploy darebbe un errore. **I propri valori li dichiara il template**, in `site/template.ts`, con i nomi dei campi di `wrangler.jsonc`:

```ts
export const templates = defineTemplates([
  {
    workerName: 'mio-template',
    examples: {
      namespace_id: ['<numero locale>', '<numero di produzione>', '<numero di anteprima>'],
      bucket_name: ['mio-template-media-local', 'mio-template-media', 'mio-template-media-preview'],
    },
  },
])
```

- **Nel template**, finché `workerName` in `site/site.ts` è quello dichiarato, i valori sono ammessi. `yarn lint` controlla però che l'elenco sia completo e aggiornato: si ferma su un valore di `wrangler.jsonc` valido in tutto l'account che manca qui (contatori, bucket, D1, KV, Hyperdrive, code, Vectorize, Analytics Engine) e su uno che non c'è più. Lo stesso avviso lo riceve un progetto nato dal template che ha già cambiato quei valori ma non `workerName`: lì l'elenco non va toccato, va scelto il nome. Con i dati aziendali veri (`isExample: false`) `yarn lint` dice solo questo.
- **In un progetto nato dal template**, appena `workerName` cambia, ognuno di quei valori rimasto in produzione o in anteprima ferma `yarn lint` e `yarn build`, con il campo e il blocco in cui si trova. Il file si lascia com'è. Il primo livello di `wrangler.jsonc` non si controlla: serve solo in locale.
- **Chi non dichiara nulla** ha solo il controllo dei valori della base. Anche questi fermano sia `yarn lint` sia `yarn build`.
- **I `namespace_id` si confrontano come numeri interi scritti in cifre**: `"01001"`, `" 1001"`, `"+1001"` e `"1001.0"` valgono `"1001"`. Ogni altra scrittura resta un valore diverso, anche se per un programma è lo stesso numero (`"1e3"`, `"0x3E9"`). Per questo in produzione e in anteprima `yarn lint` accetta solo le cifre, senza zeri iniziali, e rifiuta tutte queste scritture; `yarn build` questo controllo non lo fa.

Vale per qualunque campo, a qualunque profondità, anche per una variabile: `PUBLIC_APP_URL: ['https://app.esempio.it']`. Non serve per i Durable Object, che appartengono al loro Worker: due progetti con nomi diversi non possono condividerli. Un template nato da un altro template aggiunge la propria voce sotto quella esistente.

**Il messaggio dice anche cosa fare.** Per contatori, bucket e nomi dei Worker rimanda al [passo 2 di DEPLOY.md](DEPLOY.md#2-configurazione-del-progetto), che ne parla. Degli altri campi sa solo il template: senza indicazioni il messaggio rimanda ai [passi del progetto](DEPLOY.md#passi-del-progetto) della stessa guida, e con `hints` il template scrive la frase giusta per ogni campo, con il rimando alla sua guida:

```ts
{
  workerName: 'mio-template',
  examples: { database_id: ['<id di esempio>'], PUBLIC_APP_URL: ['https://anteprima.esempio.example'] },
  hints: {
    database_id: 'crea il database e scrivi qui il suo id (docs/DEPLOY.md, "Database")',
    PUBLIC_APP_URL: 'scrivi l’indirizzo della tua anteprima (docs/DEPLOY.md, "Ambiente di anteprima")',
  },
}
```

Un suggerimento per un campo che non è in `examples` ferma `yarn lint`.

Per un template già in uso i passi sono: riempire `site/template.ts` con i valori di oggi, eseguire `yarn lint`, che elenca quelli dimenticati, poi provare a cambiare `workerName` senza salvarlo in git: `yarn lint` deve elencarli tutti.

#### Un progetto online con un bucket della base

Cambiare il nome in `wrangler.jsonc` non sposta le immagini. In quest'ordine:

1. Scegli il nome nuovo in `wrangler.jsonc` e [crea il bucket](DEPLOY.md#4-bucket-delle-immagini), con la giurisdizione UE. In `.env` servono [credenziali](IMMAGINI.md#credenziali-per-pubblicare) valide per lui.
2. `yarn media:sync --remote`, con tutti gli originali in `media/`: lo script carica solo quelli che trova lì.
3. [Sposta il dominio delle immagini](IMMAGINI.md#bucket-e-dominio) dal bucket vecchio al nuovo: tra i due passi il sito resta senza immagini per qualche minuto.
4. Fai un commit, poi `yarn deploy`. Il bucket vecchio si elimina solo dopo aver controllato il sito, e solo se nessun altro lo usa.

### Prima di pubblicare una versione della base

I test della base girano anche nelle derivate, dove la stessa pagina può arrivare da un'altra parte: nella base la crea il Worker, in un sito vetrina è un file. Un test che lo dà per scontato qui passa e là fallisce. Due difese:

1. **`yarn test:e2e`, solo nella base**, dopo i test normali li ripete su una copia temporanea trasformata in un sito tutto statico: pagine prerenderizzate, redirect in `_redirects`, `/` statica e `not_found_handling: "404-page"`. La copia la prepara `scripts/lib/static-site.ts`; costa circa 5 minuti in più. Succede **solo senza argomenti**: con `--skip-build` o con il nome di un file di test la copia statica non viene provata. Per eseguire solo questa parte, anche su un solo file: `yarn test:e2e --static`.
2. **Una prova su ogni derivata**, in un clone temporaneo e mai nella repo vera. La copia della base non ha le pagine, i moduli e i test delle derivate:

   ```sh
   git clone <cartella della derivata> <cartella temporanea>
   cd <cartella temporanea>
   git pull --no-rebase --no-edit <cartella di web-base> main
   yarn install
   yarn lint && yarn typecheck && yarn test && yarn test:e2e
   ```

Lo stesso vale per i test unitari: `site/` e `wrangler.jsonc` cambiano in ogni progetto, che può avere altri limiti, contatori, ambienti e fonti della CSP, o nessuna anteprima. Un test che prova un controllo usa la configurazione fissa di `test/fixtures/site-example/`. Uno che legge i file veri pretende solo ciò che vale in ogni progetto; ciò che vale solo nella base lo chiede quando `workerName` è il suo.

Un test che deve sapere chi risponde lo legge **dal build** (`test/helpers/answerer.ts`), mai dalla risposta: dedurlo da un'intestazione darebbe ragione anche a una risposta sbagliata.

### Una volta sola: se la derivata è ferma a `base-v1.0.3` o prima

Alcune aggiunte del progetto hanno ora un file loro. Vanno spostate durante il primo merge, prima del commit, **anche dove git non segnala conflitti**: altrimenti resterebbero in un file della base e darebbero un conflitto a uno degli aggiornamenti successivi. Per avere il tempo di farlo, avvia il merge così:

```sh
git merge --no-commit base/main
```

1. **`package.json`, script `preview`.** Tieni la riga della base, `"preview": "node scripts/preview.ts"`. Le variabili che avevi aggiunto con `--var` vanno in `scripts/preview-setup.ts`, per esempio `vars: ({ url }) => ({ PUBLIC_APP_URL: url })`. Nome e dipendenze del progetto restano dove sono.
2. **`docs/BASE-COMUNE.md`, dipendenze.** Le righe da spostare in [DIPENDENZE-PROGETTO.md](DIPENDENZE-PROGETTO.md) sono quelle che mostra il primo comando; il secondo riporta il file a quello della base.

   ```sh
   git diff MERGE_HEAD -- docs/BASE-COMUNE.md
   git checkout MERGE_HEAD -- docs/BASE-COMUNE.md
   ```

3. **`docs/legal-templates/`.** Riporta alla versione della base anche `README.md` e `{it,en}/cookie-policy.md`, con gli stessi due comandi. I template del progetto si elencano in fondo al README, sotto "Template del progetto"; i cookie vanno in `{it,en}/cookie-policy/`, un file per gruppo ([come](legal-templates/README.md#aggiungere-cookie-alla-cookie-policy)).
4. **`nuxt.config.ts`.** Se il progetto aveva già una chiave `router`, ora ce ne sono due: git non lo segnala, `yarn typecheck` sì. Togli quella del progetto e sposta le sue opzioni in un file nuovo, `app/router.options.ts` (`export default { scrollBehaviorType: 'smooth' } satisfies RouterConfig`, con `RouterConfig` importato da `@nuxt/schema`): la riga della base resta com'è, e i prossimi aggiornamenti non possono andare in conflitto lì. Non mettere `sensitive` in quel file: vincerebbe su quello della base.
5. **`wrangler.jsonc`, `namespace_id`.** Se il progetto ha ancora 1000, 1001 o 1002 in produzione o in anteprima, `yarn lint` ora si ferma: [scegline altri](DEPLOY.md#scegliere-i-namespace_id). Lo stesso vale per i bucket `web-base-media…`: se uno contiene già le immagini di un sito online, [prima di cambiare nome](#un-progetto-online-con-un-bucket-della-base). Vale la pena cambiare anche 2000–2002 e 3000–3002, che questa guida proponeva come esempio: due progetti possono averli presi entrambi.
6. **`site/security.ts` e `thirdPartyServices` in `site/site.ts`.** Dove la CSP lascia eseguire codice, `yarn lint` e il build ora accettano solo `'self'`, `'none'` e domini `https://` scritti per intero. Se il progetto aveva un jolly o `blob:` in `script-src` o `worker-src`: [cosa fare](COOKIE.md#un-servizio-che-chiede-un-jolly).
7. **Test e2e del progetto che provocano apposta un errore del server.** `test/e2e/logs.spec.ts` ora fallisce per ogni riga `server_error` nei log dei Worker di prova. Quelle volute si dichiarano in `provokedServerErrors` di `test/e2e/project-setup.ts`, con Worker, percorso, tipo e numero, che il test fallito riporta. Le altre sono difetti da correggere.

Poi `yarn install`, i controlli di sempre e `git commit`.

Non serve altro, ma due doppioni si possono togliere: una copia di `withinOneWindow` nei test del progetto si importa ora da `test/e2e/support/limits.ts`, e un test proprio sulle richieste malformate alle route `/api/` lo sostituisce `test/e2e/api/malformed.spec.ts`, che con [`apiProbe`](#punti-di-estensione) arriva anche dietro un accesso.

### Una volta sola: se la derivata è ferma a `base-v1.0.6` o prima

Non c'è nulla da spostare. Tre cose nuove possono però fermare il merge o i controlli su ciò che il progetto ha già:

1. **Homepage.** La base ha completato quella segnaposto, `app/pages/index.vue`, e le ha dato un test, `test/nuxt/placeholder-home.test.ts`: sono entrambi [file del progetto](#b-file-di-progetto-fatti-per-essere-cambiati). Se il progetto ha già la sua homepage, git segnala un conflitto: tieni la tua (`git checkout --ours app/pages/index.vue`), poi riscrivi o elimina il test, che prova una pagina che non c'è più e fa fallire `yarn test`.
2. **`wrangler.jsonc`, `ratelimits`.** `yarn lint` ora si ferma su un binding che nessuna regola di `site/limits.ts` usa ([cosa fare](ANTI-ABUSO.md#regolare-i-limiti)) e, in produzione e in anteprima, su un `namespace_id` che non è scritto con le sole cifre.
3. **Pagine con lettere accentate o spazi nell'indirizzo**, dal nome del file (`app/pages/caffè.vue`) o dal percorso tradotto in `definePageMeta`. Il build ora si ferma e le elenca: nella sitemap finivano con un indirizzo che risponde `404`. Si rinominano con lettere senza accento, cifre e trattini; il titolo della pagina resta com'è.

### Una volta sola: se la derivata è ferma a `base-v1.0.7` o prima

Non c'è nulla da spostare. Alcuni controlli nuovi possono però fermarsi su ciò che il progetto ha già:

1. **Domini condivisi nella CSP.** Dove si esegue codice (`script-src`, `worker-src`) `yarn lint` e il build rifiutano i domini su cui può pubblicare chiunque, come `cdn.jsdelivr.net`: [cosa fare](COOKIE.md#un-dominio-su-cui-pubblica-chiunque).
2. **Una CSP in `routeRules`** ora segue le stesse regole di quella del sito, e il build si ferma se non le rispetta o se la regola arriva a una pagina di Nuxt, dove non può funzionare: [quando e come usarla](#la-csp-di-una-singola-route).
3. **Cache.** Ogni risposta del Worker senza un `Cache-Control` riceve `no-store`, non più solo le pagine e le API. Se il progetto ha una route che serve file, immagini o altro da tenere in cache, deve [dichiararlo](#cache-delle-risposte-del-worker).
4. **Pagine di un gruppo** (`request.pages`). Le scritture su quei percorsi ricevono `405`. Un gestore del progetto che lì riceve dati fuori da `/api/` va dichiarato in `request.endpoints`: [i dettagli](ANTI-ABUSO.md#le-pagine-di-unarea). Un test del progetto che si aspetta altro va corretto.
5. **`yarn deploy`** si ferma se nella cartella c'è qualcosa che non è in un commit, o se `.env.yarn` contiene credenziali: [cosa controlla](DEPLOY.md#8-primo-deploy). Se lo script `deploy` del progetto esegue prima altri comandi, quelli non devono creare o modificare file che git vede.
6. **Nome del Worker.** Un sito completo (`isExample: false`) che in `site/site.ts` ha ancora il `workerName` della base o del template ora ferma `yarn build`. Se è già online con quel nome, cambiarlo crea un Worker nuovo: segreti e dominio vanno rimessi.
7. **Hook al push.** Ogni `git push` esegue [`yarn typecheck`](#hook-git). In una cartella dove gli hook c'erano già lo aggiunge lefthook al primo commit, compreso quello del merge; `yarn install` da solo no. Dopo il merge controlla che `.git/hooks/pre-push` esista: se manca, `yarn lefthook install`.
8. **Prove delle API (`apiProbe`).** La prova delle richieste malformate ora fallisce se una route che riceve dati, per cui `test/e2e/project-setup.ts` dichiara intestazioni o un corpo, risponde solo con rifiuti che vengono prima del gestore (401, 403, 404, 405, 413, 415, 429): vuol dire che la sessione o il segreto dichiarati lì non valgono, e che finora quella route non era provata. Si corregge la prova; se una route non si può proprio raggiungere così, per lei si restituisce `null`. Se a restare fuori sono route che da sole si raggiungono, guarda le altre: le sessioni si aprono tutte prima di inviare la prima richiesta, e una route che chiude le altre sessioni di chi la chiama ("esci da tutti i dispositivi") lascia senza accesso quelle che vengono dopo. Per quella route la sessione si apre con un utente a parte.
9. **Segnaposto dei testi legali.** Un `[DA COMPLETARE …]` o `[DA VERIFICARE …]` rimasto in una pagina, in un testo di `i18n/` o in un'email ora ferma `yarn build`, che lo cerca in ciò che ha costruito: [cosa controlla](legal-templates/README.md#segnaposto). Un template che li mostra apposta nelle sue pagine di esempio continua a costruirsi con `ALLOW_EXAMPLE_DATA=true`, con un avviso.
10. **Cookie fuori dal registro.** Ogni test e2e ora fallisce se alla fine resta un cookie che `site/cookies.ts` non elenca: anche quelli di una sessione, di un accesso con un fornitore esterno o di un secondo fattore. Si aggiungono al registro, sotto "Cookie del progetto": [come funziona](COOKIE.md#come-funziona).

E un passo da fare a mano, una volta per dominio: la [regola WAF contro i bot](ANTI-ABUSO.md#regola-waf-contro-i-bot-che-cercano-falle).

## A chi appartiene ogni file

Le tre categorie qui sotto riguardano i file che arrivano da `web-base`. Un template ne aggiunge di suoi, e per un'app nata da lui valgono le regole della [categoria (d)](#d-file-di-un-template-le-sue-app-li-estendono).

### (a) File della base: nelle derivate non si toccano

| Percorso                                                                                                                                                                                                                       | Contenuto                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modules/`                                                                                                                                                                                                                     | Lettura di `site/`, controlli del build, entry del Worker, `_headers`                                                                                                                                                             |
| `shared/` (file esistenti)                                                                                                                                                                                                     | Schemi, CSP, funzioni comuni. `shared/types/worker-env.d.ts` è generato da `yarn cf:types`                                                                                                                                        |
| `server/worker-entry.ts`, `server/error-handler.ts`, `server/plugins/`                                                                                                                                                         | Ingresso del Worker, errori, intestazioni                                                                                                                                                                                         |
| `server/durable/limiter.ts`                                                                                                                                                                                                    | Contatori anti-abuso                                                                                                                                                                                                              |
| `server/utils/` (file esistenti)                                                                                                                                                                                               | Anti-abuso, email, variabili d'ambiente                                                                                                                                                                                           |
| `server/api/{challenge,consent,contact}.post.ts`, `server/routes/_media/`                                                                                                                                                      | Endpoint della base                                                                                                                                                                                                               |
| `server/emails/` (file esistenti)                                                                                                                                                                                              | Testi delle email: notifica, risposta automatica, avviso di tetto                                                                                                                                                                 |
| `app/composables/`, `app/plugins/`, `app/utils/`, `app/providers/` (file esistenti), `app/components/MediaImage.vue`                                                                                                           | Logica lato browser                                                                                                                                                                                                               |
| `i18n/i18n.config.ts`, `i18n/locales/*/base.json`                                                                                                                                                                              | Formati e testi della base                                                                                                                                                                                                        |
| `scripts/` tranne `preview-setup.ts`                                                                                                                                                                                           | Comandi `yarn …`                                                                                                                                                                                                                  |
| `test/` (file esistenti, tranne quelli in (b) e (c))                                                                                                                                                                           | Test della base. Azienda, sito, cookie e `wrangler.jsonc` dei test unitari sono fissi (`test/fixtures/site-example/`); limiti aggiunti dal progetto, sicurezza e coerenza tra `site/` e `wrangler.jsonc` si provano sui file veri |
| `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `.editorconfig`, `.gitattributes`, `.nvmrc`, `.yarnrc.yml`, `tsconfig*.json`, `vitest.config.ts`, `playwright.config.ts`, `lefthook.yml`, `.github/dependabot.yml` | Strumenti                                                                                                                                                                                                                         |
| `docs/` tranne i file elencati in (b) e (c)                                                                                                                                                                                    | Documentazione della base                                                                                                                                                                                                         |
| `README.md` dentro `app/`, `server/`, `site/`, `test/fixtures/`                                                                                                                                                                | Una riga che spiega la cartella                                                                                                                                                                                                   |

Un progetto aggiunge **file nuovi** in tutte queste cartelle senza problemi: ad esempio `server/api/register.post.ts`, `server/emails/benvenuto.ts`, `server/durable/sessioni.ts`, `test/e2e/account.spec.ts`. I conflitti nascono solo modificando quelli esistenti. **"File esistenti" vuol dire i file della base**: quelli che un template ha aggiunto nelle stesse cartelle seguono la [categoria (d)](#d-file-di-un-template-le-sue-app-li-estendono).

### (b) File di progetto: fatti per essere cambiati

| Percorso                                                                   | Cosa ci si mette                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `site/company.ts`, `site/site.ts`, `site/media.json`                       | Dati aziendali, dominio, email, immagini                                                                                                                                                                                                                                                                                     |
| `site/log-events.ts`                                                       | Nomi degli eventi che il progetto scrive nei log: nella base l'elenco è vuoto                                                                                                                                                                                                                                                |
| `docs/FILE-DEL-TEMPLATE.md`                                                | Solo in un template: a chi appartiene ogni file che aggiunge alla base → [categoria (d)](#d-file-di-un-template-le-sue-app-li-estendono)                                                                                                                                                                                     |
| `site/template.ts`                                                         | Solo in un template: i suoi valori di esempio in `wrangler.jsonc`, che i progetti nati da lì devono cambiare. Nella base l'elenco è vuoto                                                                                                                                                                                    |
| `app/assets/css/main.css`                                                  | Token di design: colori, font, raggi                                                                                                                                                                                                                                                                                         |
| `app/assets/css/consent.css`                                               | Aspetto del banner dei cookie, solo con variabili CSS                                                                                                                                                                                                                                                                        |
| `i18n/locales/{it,en}/project.json`                                        | Testi del progetto. Una chiave uguale a una di `base.json` la sostituisce                                                                                                                                                                                                                                                    |
| `app/app.vue`, `app/error.vue`, `app/pages/`                               | Pagine: homepage, errore e contatti della base sono segnaposto                                                                                                                                                                                                                                                               |
| `app/layouts/`, `app/components/` (file nuovi)                             | Grafica                                                                                                                                                                                                                                                                                                                      |
| `public/`                                                                  | Favicon, icone e font (`public/fonts/`). Nessuna altra immagine. Git non conserva le cartelle vuote: creala al primo file. Tutto ciò che contiene viene pubblicato così com'è, quindi niente README o appunti. Finché manca `favicon.ico`, ogni visita costa una richiesta in più al Worker, che risponde con un'icona vuota |
| `README.md` (quello principale)                                            | Va riscritto dalla derivata                                                                                                                                                                                                                                                                                                  |
| `test/e2e/placeholder-pages.spec.ts`, `test/nuxt/placeholder-home.test.ts` | Test di homepage, menu e pagina di errore segnaposto: si riscrivono con le pagine vere                                                                                                                                                                                                                                       |
| `test/fixtures/project-env.ts`                                             | Valori finti, per i test unitari, delle variabili di `site/env.ts`. Mai segreti veri                                                                                                                                                                                                                                         |
| `test/e2e/project-setup.ts`                                                | Aggiunte ai test e2e: variabili, finti servizi, preparazione dei dati                                                                                                                                                                                                                                                        |
| `scripts/preview-setup.ts`                                                 | Aggiunte a `yarn preview`: variabili che dipendono dall'indirizzo locale, es. quello pubblico dell'app                                                                                                                                                                                                                       |
| `docs/DIPENDENZE-PROGETTO.md`                                              | Pacchetti aggiunti dal progetto, con licenza e motivo                                                                                                                                                                                                                                                                        |

### (c) File misti: la base li aggiorna, il progetto li estende

Aggiungi **solo nel punto indicato**: tenere le aggiunte in un blocco a parte evita quasi tutti i conflitti.

| File                                                              | Dove aggiungere                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wrangler.jsonc`                                                  | Sotto "Aggiunte del progetto", **in tutti e tre i blocchi** (locale, `production`, `preview`): i binding non si ereditano. Nuovi elementi di un elenco esistente (es. un secondo bucket): in fondo all'elenco. Nuove classi Durable Object: anche in `exports`                                                                                                                                                                                     |
| `nuxt.config.ts`                                                  | In fondo, sotto "Aggiunte del progetto" (`routeRules`, opzioni di altri moduli). Nuovi moduli: in fondo a `modules`. Route da prerenderizzare: in `nitro.prerender`                                                                                                                                                                                                                                                                                |
| `package.json`, `yarn.lock`                                       | Dipendenze in ordine alfabetico, script in fondo. Ogni dipendenza nuova va aggiunta alla tabella di [DIPENDENZE-PROGETTO.md](DIPENDENZE-PROGETTO.md): un test lo pretende. `yarn.lock` lo riscrive `yarn install`, mai a mano                                                                                                                                                                                                                      |
| `site/cookies.ts`                                                 | Sotto "Cookie del progetto"                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `site/limits.ts`                                                  | Quote sotto "Quote del progetto"; blocchi in `lockouts`; endpoint in `request.endpoints`; scopi in `altcha.purposes`; classi di email in `email.ceilings`                                                                                                                                                                                                                                                                                          |
| `site/env.ts`                                                     | Segreti e variabili del progetto, con il loro schema Zod. In `publicVars` le variabili pubbliche con un nome da segreto                                                                                                                                                                                                                                                                                                                            |
| `site/security.ts`                                                | I domini dei servizi esterni **non** vanno qui ma in `site/site.ts`. Si modifica solo per cambiare una regola di fondo                                                                                                                                                                                                                                                                                                                             |
| `.dev.vars.example`, `.env.example`                               | In fondo, sotto "Segreti del progetto"                                                                                                                                                                                                                                                                                                                                                                                                             |
| `.gitleaks.toml`                                                  | Nuove regole in fondo                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `.github/workflows/ci.yml`                                        | Passi del progetto dove indicato dal commento "Passi del progetto". **In un sito vero togli `ALLOW_EXAMPLE_DATA`** dal passo "Build": nasconderebbe pagine legali o dominio delle immagini mancanti                                                                                                                                                                                                                                                |
| `.gitignore`                                                      | In fondo                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `.claude/settings.json`                                           | Nuovi divieti in fondo a `permissions.deny`. Non togliere quelli presenti                                                                                                                                                                                                                                                                                                                                                                          |
| `test/e2e/contact.spec.ts`                                        | Se il form del progetto ha etichette o struttura diverse si adattano **solo** i selettori, mai ciò che il test verifica                                                                                                                                                                                                                                                                                                                            |
| `docs/SEGRETI.md`                                                 | In fondo, "Segreti del progetto"                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `docs/CHECKLIST-LEGALE.md`                                        | In fondo, "Righe del progetto"                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `docs/DEPLOY.md`                                                  | In fondo, "Passi del progetto", **al posto** della riga che dice che nella base non ce ne sono. Per ogni passo va scritto quando si fa, perché chi pubblica ci arriva da tre punti della guida: una volta prima del primo deploy (e dopo quale passo, di solito il 4), prima di ogni deploy (ciò che si ripete, come le migrazioni di un database), oppure dopo. Qui vanno indicati anche i segreti del progetto da cui dipendono dati già salvati |
| `docs/legal-templates/{it,en}/privacy/`                           | Un **file nuovo** per ogni sezione, con il numero libero giusto (es. `45-account.md`)                                                                                                                                                                                                                                                                                                                                                              |
| `docs/legal-templates/{it,en}/cookie-policy/`                     | Un **file nuovo** per i cookie del progetto: `10-…` tecnici, `20-…` con consenso                                                                                                                                                                                                                                                                                                                                                                   |
| `docs/legal-templates/{it,en}/`, `docs/legal-templates/internal/` | Un **file nuovo** per ogni altra pagina legale (es. `terms.md`) o documento interno                                                                                                                                                                                                                                                                                                                                                                |
| `docs/legal-templates/README.md`                                  | In fondo, "Template del progetto"                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AGENTS.md`                                                       | In fondo, "Regole del progetto"                                                                                                                                                                                                                                                                                                                                                                                                                    |

### (d) File di un template: le sue app li estendono

Un template (`WebSite-base`, `WebApp-base`) aggiunge alla base file suoi: cartelle intere, come quella di un database; file dentro le cartelle della categoria (a), come altri endpoint in `server/api/` o altre funzioni in `server/utils/`; file di configurazione accanto a quelli di `site/`. Per la base sono file nuovi, e le tabelle qui sopra non ne parlano. Per un'app nata da quel template sono invece file già presenti: alcuni non vanno toccati, altri sono fatti per essere riscritti, altri si estendono in un punto preciso, e quali siano lo sa solo il template.

- **Il template li elenca in [FILE-DEL-TEMPLATE.md](FILE-DEL-TEMPLATE.md)**, con le stesse categorie (a), (b) e (c). Quel file è suo: la base non lo modifica, quindi un merge della base non lo tocca.
- **Un'app** legge prima quel documento, poi questo. Dove i due parlano dello stesso file vale quello del template, che conosce le sue aggiunte: se la sua guida dice di estendere un file in un punto, lì si può.
- **Un file che non compare in nessuno dei due** è del progetto.
- Nei conflitti di un merge dal template vale lo stesso schema scritto [all'inizio](#aggiornare-una-derivata), con le categorie del template.

## Punti di estensione

Come aggiungere le cose più comuni senza toccare i file della base:

| Serve…                                                                   | Come                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Un endpoint protetto                                                     | Nuovo file in `server/api/` con `defineProtectedHandler`, quote in `site/limits.ts` → [ANTI-ABUSO.md](ANTI-ABUSO.md)                                                                                                                                                                                                                                                                                                                                                                                          |
| ALTCHA su un altro endpoint                                              | Nome in `altcha.purposes`, `useAltcha('<nome>')` nel browser, `guard.enforceAltcha()` sul server                                                                                                                                                                                                                                                                                                                                                                                                              |
| Un altro form, con gli stessi messaggi d'errore                          | `useFormError()` e `toFormError()` → [FORM-CONTATTO.md](FORM-CONTATTO.md#un-altro-form)                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Un webhook autenticato con un segreto                                    | Esenzione esplicita `origin: { exempt: true, reason: '…' }` in `site/limits.ts`                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Un limite per IP sulle letture di un endpoint o delle pagine di un'area  | `readBurst` su una regola di `endpoints`, o un gruppo in `request.pages` di `site/limits.ts`, più il binding in `wrangler.jsonc` → [ANTI-ABUSO.md](ANTI-ABUSO.md#raffiche-anche-sulle-letture)                                                                                                                                                                                                                                                                                                                |
| Un template email                                                        | Nuovo file in `server/emails/` → [EMAIL.md](EMAIL.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Un evento nei log                                                        | Nome in `site/log-events.ts`, poi `logEvent()` → [ANTI-ABUSO.md](ANTI-ABUSO.md#registrare-eventi-del-progetto)                                                                                                                                                                                                                                                                                                                                                                                                |
| Un segreto                                                               | `site/env.ts` → [SEGRETI.md](SEGRETI.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Un cookie o un servizio esterno                                          | `site/cookies.ts` e `site/site.ts` → [COOKIE.md](COOKIE.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Una pagina legale in più (es. termini)                                   | Voce in `legalPages` di `site/site.ts`: il build si blocca finché la pagina non esiste. Il suo testo di partenza → [legal-templates](legal-templates/README.md#aggiungere-un-template)                                                                                                                                                                                                                                                                                                                        |
| Un Durable Object                                                        | Nuovo file in `server/durable/` (viene esportato da solo), più `exports` e binding in `wrangler.jsonc`, poi `yarn cf:types`                                                                                                                                                                                                                                                                                                                                                                                   |
| Un secondo bucket, D1, Cron Trigger                                      | `wrangler.jsonc`, poi `yarn cf:types`                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Una pagina                                                               | File in `app/pages/`; l'indirizzo in ogni lingua con `definePageMeta({ i18n: { paths: { it, en } } })`, come in `app/pages/contact.vue`. Solo lettere senza accento, cifre e trattini: `yarn build` si ferma su un indirizzo da codificare (`/it/caffè`), che nella sitemap finirebbe in una forma che risponde 404                                                                                                                                                                                           |
| Pagine prerenderizzate                                                   | `nitro.prerender` o `routeRules` in `nuxt.config.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Opzioni del router del progetto                                          | File nuovo `app/router.options.ts`, non una seconda chiave `router` in `nuxt.config.ts`. Mai `sensitive`: quello della base tiene un solo indirizzo per pagina                                                                                                                                                                                                                                                                                                                                                |
| Uno script inline scritto da un modulo o da un plugin del server         | Con `useHead()`, oppure aggiunto in coda (`push`) a `html.head`, `html.bodyAppend` o `html.body` nell'hook `render:html`: riceve da solo l'hash della CSP, anche sulle pagine `ssr: false`. Se invece un plugin riscrive `html.body`, in quella pagina non viene autorizzato nessuno script del contenuto, nemmeno quelli dei moduli: il build non se ne accorge e il browser li blocca. Lo segnala solo un test e2e che apre la pagina: `test/e2e/pages.spec.ts` apre quelle della sitemap                   |
| Un'intestazione diversa su una pagina o un file                          | `Referrer-Policy` e `Content-Security-Policy` impostate da una route (`setResponseHeader`) o in `routeRules` valgono al posto di quelle di `site/security.ts`, tranne negli errori. Vale anche per le risposte di un `proxy`: controlla cosa arriva dall'altro server. Es. `no-referrer` sulle pagine con un token, `default-src 'none'; sandbox` sui file caricati dagli utenti. La CSP si cambia così solo su ciò che non è una pagina di Nuxt: [La CSP di una singola route](#la-csp-di-una-singola-route) |
| Una pagina o un file del Worker che si può tenere in cache               | Una riga in `routeRules` → [Cache delle risposte del Worker](#cache-delle-risposte-del-worker)                                                                                                                                                                                                                                                                                                                                                                                                                |
| Valori di esempio di un template che nessun progetto deve tenere         | `site/template.ts` → [Un template e i progetti che ne nascono](#un-template-e-i-progetti-che-ne-nascono)                                                                                                                                                                                                                                                                                                                                                                                                      |
| Una variabile pubblica come `APPLE_KEY_ID`                               | `wrangler.jsonc`, più il nome in `publicVars` di `site/env.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Un form HTML classico (urlencoded)                                       | `readForm(schema)` → [ANTI-ABUSO.md](ANTI-ABUSO.md#form-classici-e-altri-formati)                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Un finto servizio, una variabile o dati (es. migrazioni D1) nei test e2e | `test/e2e/project-setup.ts`, tipi in `scripts/lib/e2e-setup.ts`. Le variabili `TEST_*` sono rifiutate in anteprima e produzione, anche quelle del progetto                                                                                                                                                                                                                                                                                                                                                    |
| Le richieste malformate anche dietro un accesso                          | `apiProbe` in `test/e2e/project-setup.ts`: intestazioni (es. il cookie di una sessione) e un corpo valido per le proprie route `/api/`. Senza, `test/e2e/api/malformed.spec.ts` le prova comunque, ma una route protetta risponde sempre 401. Con una prova dichiarata, se una route che riceve dati risponde ancora solo con rifiuti che vengono prima del gestore il test fallisce: la sessione o il segreto non valgono                                                                                    |
| Un test che provoca apposta un errore del server                         | `provokedServerErrors` in `test/e2e/project-setup.ts`, con il numero esatto: ogni altra riga `server_error` nei log fa fallire gli e2e                                                                                                                                                                                                                                                                                                                                                                        |
| Una variabile in `yarn preview`, es. l'indirizzo pubblico dell'app       | `scripts/preview-setup.ts`, che riceve l'indirizzo del Worker locale. Un valore fisso va in `vars` di `wrangler.jsonc`, un segreto in `.dev.vars`                                                                                                                                                                                                                                                                                                                                                             |

Uno script inline scritto con `useHead()` o in `render:html` viene autorizzato per intero, con tutto ciò che contiene. Non metterci mai un testo scritto da altri (un nome, un parametro dell'indirizzo), nemmeno tra virgolette: passalo come dato, nel payload di Nuxt o in un `<script type="application/json">`, e fallo leggere allo script.

## La pagina `/`

`/` non ha contenuto: porta a `/it` o `/en`. La lingua del browser conta solo al primo accesso, poi vale quella ricordata nel cookie `i18n_locale`. Chi risponde si sceglie con `rootPage` in `site/site.ts`; i test verificano entrambe le modalità.

|                      | `rootPage: 'worker'` (default)               | `rootPage: 'static'`                                     |
| -------------------- | -------------------------------------------- | -------------------------------------------------------- |
| Chi risponde         | Il Worker, con un redirect `302`             | Un file statico, con un piccolo script che cambia pagina |
| Costo                | Una richiesta al Worker (quota giornaliera)  | Nessuno: i file statici sono gratuiti e illimitati       |
| Se la quota è finita | `/` non risponde                             | `/` continua a funzionare                                |
| Senza JavaScript     | Funziona, con la lingua giusta               | Va alla lingua di default                                |
| Adatta a             | Web app, siti con pagine generate dal Worker | Siti tutti prerenderizzati                               |

**Per i motori di ricerca** `/` non è una versione della home, in nessuna delle due modalità: non è nella sitemap e nessuna pagina la indica come alternativa. `x-default` è sempre la versione nella lingua di default (`/it` per la home, `/it/contatti` per i contatti), ed è lo stesso su ogni versione della pagina e nella sitemap: Google ignora gli `hreflang` che non sono ricambiati, e un redirect non può ricambiarli. La pagina statica dichiara `canonical` e `hreflang` uguali a quelli di `/it`. Lo verifica `test/e2e/api/hreflang.spec.ts`.

## La CSP di una singola route

Serve per ciò che non è una pagina di Nuxt: un file caricato da un utente, un documento HTML scritto da un gestore. **Sostituisce per intero** quella del sito, non vi si aggiunge: con il solo `frame-ancestors https://partner.example` il browser ammetterebbe qualsiasi script. Va scritta completa:

```ts
routeRules: {
  // Un file di un utente: non parte nessuno script
  '/allegati/**': { headers: { 'Content-Security-Policy': "default-src 'none'; sandbox" } },
  // Un documento che un altro sito può incorporare
  '/widget': {
    headers: {
      'Content-Security-Policy':
        "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors https://partner.example",
    },
  },
},
```

- **Quelle in `routeRules`** il build le controlla con le [regole della CSP del sito](COOKIE.md#aggiungere-un-servizio-di-terze-parti): niente jolly né domini su cui pubblica chiunque dove si esegue codice, e nessuna direttiva mancante. Se non vanno bene si ferma, anche con `ALLOW_EXAMPLE_DATA=true`, e dice quale route è. `yarn lint` non le vede, perché non carica `nuxt.config.ts`.
- **Quelle impostate dal codice** (`setResponseHeader` in un gestore, o la risposta di un `proxy`) **non le controlla nessuno**: esistono solo quando la route risponde. Nemmeno quelle scritte a mano in un file `public/_headers`: usa `routeRules`, che arriva allo stesso file. Applica le stesse regole a mano e guarda la risposta con `yarn preview`.
- **Non a una pagina di Nuxt.** Se la rende il Worker vince la CSP del sito, con gli hash dei suoi script; se è prerenderizzata vince quella della route, senza gli hash, e i suoi script non partono. Per le pagine si cambia `site/security.ts`, che vale per tutte. Il build si ferma quando una regola con una CSP arriva di sicuro a una pagina: scritta per il suo indirizzo (`/it/contatti`) o per tutto ciò che sta sotto un percorso che la contiene (`/it/**`, `/**`). Restringi la regola a ciò che non è una pagina. Non se ne accorge se la regola ha parametri (`/it/*/x`) o indica un solo indirizzo di una pagina che ne ha molti (`/it/prodotti/scarpa` per `prodotti/[slug].vue`): lì lo dice solo un test e2e che apre la pagina, come `test/e2e/pages.spec.ts`.

## Cache delle risposte del Worker

Ciò che il Worker crea al momento può contenere i dati di chi lo chiede: una pagina, ma anche una ricevuta in PDF o un'esportazione. Esce quindi con `Cache-Control: no-store`: non lo conservano né il browser né una cache in mezzo. Il valore predefinito vale solo se la route non ne dichiara un altro.

| Risposta                                                  | `Cache-Control` se la route non dice nulla          |
| --------------------------------------------------------- | --------------------------------------------------- |
| Pagina HTML del Worker, e ogni suo redirect (anche `301`) | `no-store`                                          |
| `/api/…`                                                  | `no-store`                                          |
| Errori                                                    | `no-store`, sempre: qui una dichiarazione non conta |
| Altri contenuti del Worker (testo, immagini, PDF)         | `no-store`                                          |
| Pagine prerenderizzate e file statici                     | Le regole di `_headers`, che non cambiano           |

Con `no-store` il tasto Indietro può richiedere di nuovo la pagina, invece di mostrare quella già vista. Per una pagina pubblica, **uguale per tutti**, basta una riga in `nuxt.config.ts`:

```ts
routeRules: {
  '/it/prezzi': { headers: { 'cache-control': 'public, max-age=300' } },
  // Anche per un redirect che non cambierà
  '/it/listino': {
    redirect: { to: '/it/prezzi', statusCode: 301 },
    headers: { 'cache-control': 'public, max-age=300' },
  },
},
```

- Per 5 minuti chi l'ha già vista rivede la stessa copia, anche se la cambi.
- In un gestore si scrive `setResponseHeader(event, 'Cache-Control', 'public, max-age=300')`. **Vale anche per un'immagine o un file** servito da un gestore del progetto: senza questa riga il browser lo richiede ogni volta, e ogni richiesta consuma quota. Un `ETag` da solo non basta.
- **Mai su una pagina con dati dell'utente**, nemmeno solo il nome nel menu, e nemmeno con un jolly che la comprende (`/it/**`).
- `swr` qui non ha effetto: ogni pagina resa dal Worker può impostare il cookie della lingua, e Nitro non conserva una risposta che imposta un cookie. Resta `no-store`.
- Se il contenuto cambia solo quando pubblichi, prerenderizzala: è più veloce e non consuma quota.

## Soluzioni tecniche da conoscere

### Durable Object nello stesso Worker

Nitro 2, usato da Nuxt 4, non ha un modo ufficiale per esportare una classe Durable Object dal Worker. `modules/worker/index.ts` sostituisce quindi il punto d'ingresso generato da Nitro con `server/worker-entry.ts`, che ripete l'handler originale ed esporta le classi di `server/durable/`.

- È una tecnica **non ufficiale**, isolata in quel modulo e attiva solo nel build per Cloudflare (non in sviluppo né durante il prerender).
- Il build **si ferma** se una classe non risulta esportata; lo verificano anche un test unitario e uno sull'output compilato.
- Con Nuxt 5 / Nitro 3 è previsto un file `server.ts` in cui esportarle direttamente: a quel punto il modulo si semplifica.
- `wrangler.jsonc` usa il blocco `exports`, oggi consigliato da Cloudflare al posto di `migrations`. Dopo il primo deploy non si può tornare indietro.

### Dati dei contatori nella UE

Il Durable Object dei contatori si crea con giurisdizione UE (`quotaStore.jurisdiction: 'eu'` in `site/limits.ts`); quelli del progetto devono chiederla nel proprio codice. In locale non è supportata: `workerd` risponde `Jurisdiction restrictions are not implemented in workerd.`, perciò con `APP_ENV=development` si salta. Di conseguenza **il primo vero collaudo è l'invio di prova dopo il deploy**: cosa fare se non funziona è in [DEPLOY.md](DEPLOY.md#9-invio-di-prova).

> **Non verificato sul servizio reale.** I test provano, con un Durable Object finto, che fuori dal locale il codice chieda sempre la giurisdizione UE e che un suo errore fermi la richiesta con `503`, senza ripieghi. Che Cloudflare la accetti per questo Worker e questo piano **non è stato provato**: lo dirà il primo invio di prova.

### `wrangler.jsonc` scritto a mano

La configurazione che Nitro sa generare non ammette ambienti (`--env production`). Il file resta quindi statico e `yarn lint` controlla che nomi, domini e limiti coincidano con `site/`.

### `resolutions` in `package.json`

Forzano la versione di una dipendenza indiretta. Ognuna va giustificata e tolta appena possibile: quelle della base qui, quelle di un progetto in [DIPENDENZE-PROGETTO.md](DIPENDENZE-PROGETTO.md).

| Voce                           | Motivo                                                                                                                                                                                                                                                                        | Quando toglierla                                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `@mapbox/node-pre-gyp/tar` 8.x | La versione richiesta (7.x) ha vulnerabilità di severità alta segnalate da `yarn npm audit`. Catena: `nitropack` → `@vercel/nft` → `@mapbox/node-pre-gyp` → `tar`. Il pacchetto usa `tar` solo nei comandi per installare e pubblicare moduli nativi, che il build non esegue | Quando `yarn why tar` mostra che `@mapbox/node-pre-gyp` richiede già una versione corretta, o non c'è più |

### Avvisi noti di `yarn npm audit`

La CI si ferma per le vulnerabilità di severità **alta** o critica (`yarn npm audit --all --recursive --severity high`), e oggi non ce ne sono. Senza `--severity` compaiono anche questi avvisi **moderati**, noti e accettati (stato a dicembre 2026):

| Pacchetto                 | Avviso                                                                                                                                                                                                               | Chi lo porta                                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `glob` 13.0.7             | Uno schema di ricerca costruito ad arte può bloccare il programma che lo elabora ([GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c))                                                          | `@vue/test-utils` → `js-beautify`                                                                      |
| `minimatch` 10.2.6        | Come sopra, più uno schema che trova più o meno file del dovuto ([GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4)) | `@vue/test-utils` → `js-beautify` → `editorconfig` e `glob`; `nitropack` → `archiver` → `readdir-glob` |
| `node-domexception` 1.0.0 | Non è una vulnerabilità: il pacchetto è superato, perché Node ha già ciò che offre                                                                                                                                   | `wrangler` → `cloudflare` → `formdata-node`                                                            |

**Perché si accettano.** Sono strumenti di test, di build e di deploy: girano sul computer di chi sviluppa e in CI, e nel sito pubblicato non ci sono. I primi due avvisi si sfruttano solo facendo elaborare uno schema scelto da chi attacca, e qui gli schemi li scrivono quei pacchetti. **Perché non si forzano** con `resolutions`: chi li usa chiede una versione precisa, e la correzione è in una versione maggiore diversa, che nessuno ha provato con loro. Romperebbe i test o il build per togliere un rischio che non c'è.

Per ricontrollare, per esempio dopo un aggiornamento:

```sh
yarn npm audit --all --recursive
yarn why minimatch
```

Il secondo comando mostra chi porta ogni versione. Se un avviso non compare più, togli la sua riga. Se ne compare uno **nuovo**, prima di aggiungerlo qui guarda chi lo porta: se il pacchetto finisce nel sito (colonna "Dove gira" [qui sotto](#dipendenze-e-licenze)) non vale questo ragionamento, e va aggiornato. Per sapere se il codice di un pacchetto è nel sito, dopo `yarn build`:

```sh
grep -rl minimatch .output
```

Nessun file elencato: non c'è.

### `@cloudflare/workers-types`

`yarn cf:types` genera i tipi dei binding ma non quelli del runtime (`--include-runtime=false`). I tipi completi del runtime dichiarano infatti un `Element` globale che si fonde con quello del browser e fa fallire il controllo dei tipi nei componenti Vue. Il pacchetto permette di importare solo i tipi che servono, dove servono.

### Hook git

Li installa il primo `yarn install`, con lefthook (`lefthook.yml`):

- **a ogni commit**: gitleaks, ESLint e Prettier sui file del commit, e la forma del messaggio;
- **a ogni push**: `yarn typecheck` su tutto il progetto, circa un minuto. ESLint non vede un errore di tipo, e Vitest esegue un test anche se non compila.

Il controllo al push guarda i file come sono sul disco, non ciò che si invia. Quindi:

- con modifiche non ancora committate il risultato può essere diverso da quello della CI;
- se invii un ramo diverso da quello aperto nella cartella (da `main`, `git push origin altro-ramo`) controlla `main`, e un errore dell'altro ramo passa;
- parte anche quando il push cancella un ramo, invia solo un tag o non ha nulla da inviare.

Se manca `node_modules/` gli hook non girano affatto, né al push né al commit: lefthook scrive `Can't find lefthook in PATH` e lascia passare. E Yarn non riesegue l'installazione degli hook a ogni `yarn install`: se la prima è avvenuta con la variabile `CI` impostata, o prima che la cartella fosse un repository git, in `.git/hooks/` non c'è nulla e nessuno avvisa. Devono esserci `pre-commit`, `commit-msg` e `pre-push`; si rimettono con `yarn lefthook install`. Per questo l'ultima parola è della CI, che su ciò che arriva ripete gitleaks, `yarn lint` e `yarn typecheck` (la forma dei messaggi no).

In un'emergenza, e solo per il controllo dei tipi:

```sh
LEFTHOOK_EXCLUDE=typecheck git push
```

Mai `--no-verify`, che al commit salterebbe anche gitleaks.

### Nessuno script di installazione

`enableScripts: false` in `.yarnrc.yml`: nessun pacchetto esegue codice durante `yarn install`. Quelli che ne avrebbero uno sono in `dependenciesMeta` con `built: false` e funzionano comunque. Per abilitarne uno: `built: true`, scrivendo il motivo (qui, o in [DIPENDENZE-PROGETTO.md](DIPENDENZE-PROGETTO.md) se serve a un progetto). Inoltre `npmMinimalAgeGate: 3d` rifiuta le versioni pubblicate da meno di tre giorni.

### Aggiornare Yarn

`packageManager` in `package.json` contiene la versione di Yarn **e il suo hash**: `yarn@<versione>+sha512.<hash>`. Quando Corepack scarica quella versione confronta il file con l'hash e, se non coincide, si ferma (`Mismatch hashes`) senza eseguirlo. Una versione già scaricata sul computer non viene ricontrollata; in CI si scarica ogni volta. Vanno quindi cambiati **insieme**, e lo fa questo comando (Dependabot non aggiorna questa voce):

```sh
corepack use yarn@4.19.0
```

con la versione nuova al posto di quella dell'esempio. Scrive versione e hash, poi esegue `yarn install`: controlla con `git diff` che in `yarn.lock` non sia cambiato altro. L'hash è calcolato su ciò che ha appena scaricato da `repo.yarnpkg.com`. Per confrontarlo con una seconda fonte, il registro npm, il risultato di questo comando deve essere lo stesso:

```sh
curl -s https://registry.npmjs.org/@yarnpkg/cli-dist/-/cli-dist-4.19.0.tgz | tar -xzOf - package/bin/yarn.js | shasum -a 512
```

Cambiando solo la versione a mano, senza l'hash, Yarn funzionerebbe ma senza verifica: per questo un test lo rifiuta. Anche Corepack ha una versione fissa, in `.github/workflows/ci.yml` e nel README: si cambiano insieme.

### `h3`, `@nuxt/kit` e `nitropack` non dichiarati

Il codice della base li importa, ma in `package.json` non ci sono, ed è una scelta. Sono dipendenze di Nuxt e devono essere **la stessa copia** che usa Nuxt: dichiarandoli, un aggiornamento di Nuxt (o di Dependabot, che li tratterebbe come pacchetti a sé) potrebbe installarne due versioni diverse. Questi pacchetti si scambiano oggetti (la richiesta, gli errori, il contesto di Nuxt) e due versioni non è detto che si capiscano: l'errore può comparire solo a sito acceso. Senza dichiararli arriva sempre quella che Yarn mette in cima a `node_modules/`, che oggi è quella di Nuxt.

Non è garantito che resti così: un altro pacchetto di sviluppo installa già `h3` 2, incompatibile, in una cartella sua. Se un aggiornamento le scambiasse, `test/unit/ci/toolchain.test.ts` fallisce. In quel caso:

1. `yarn why h3` (o il pacchetto indicato dal test) mostra chi porta ogni versione.
2. Se la causa è un aggiornamento appena fatto, prova prima `yarn dedupe`; se non basta, rimandalo o aggiorna insieme anche Nuxt.
3. Se il pacchetto è sparito perché Nuxt non lo usa più, vanno cambiati gli import: di solito è il passaggio a una versione maggiore di Nuxt o Nitro, e la sua guida dice con cosa.
4. Solo se non c'è altro modo, dichiaralo in `package.json` con la **stessa versione** che `yarn why` mostra per Nuxt, controlla che il test passi, aggiungi la riga alla tabella qui sotto e una regola `ignore` in `.github/dependabot.yml`. Va tolto appena possibile.

## Dipendenze e licenze

Solo software open source e gratuito. La colonna "Dove gira" dice se il pacchetto finisce nel sito pubblicato o resta sul computer di chi sviluppa. Le versioni sono in `package.json`, fissate una per una; un test confronta questa tabella, più quella del progetto in [DIPENDENZE-PROGETTO.md](DIPENDENZE-PROGETTO.md), con `package.json` e con la licenza dichiarata da ogni pacchetto installato, così un aggiornamento che cambia licenza non passa inosservato.

| Pacchetto                     | Licenza           | Dove gira                                  | A cosa serve                                                        |
| ----------------------------- | ----------------- | ------------------------------------------ | ------------------------------------------------------------------- |
| `@nuxt/fonts`                 | MIT               | build                                      | Font serviti dal nostro dominio, nessun CDN                         |
| `@nuxt/image`                 | MIT               | sito                                       | Componente e provider delle immagini                                |
| `@nuxtjs/i18n`                | MIT               | sito                                       | Lingue, percorsi `/it/` e `/en/`                                    |
| `@nuxtjs/robots`              | MIT               | build                                      | `robots.txt`                                                        |
| `@nuxtjs/sitemap`             | MIT               | build                                      | Sitemap multilingua                                                 |
| `altcha`                      | MIT               | browser                                    | Widget della verifica anti-bot                                      |
| `altcha-lib`                  | MIT               | Worker                                     | Creazione e verifica delle challenge                                |
| `disposable-email-domains-js` | CC0-1.0           | Worker, solo se `blockDisposable` è acceso | Elenco dei domini email usa e getta                                 |
| `nuxt`                        | MIT               | sito                                       | Framework                                                           |
| `vanilla-cookieconsent`       | MIT               | browser                                    | Banner e preferenze dei cookie                                      |
| `vue`                         | MIT               | sito                                       | Framework                                                           |
| `vue-router`                  | MIT               | sito                                       | Navigazione tra le pagine                                           |
| `zod`                         | MIT               | sito                                       | Validazione di form, configurazione e variabili                     |
| `@cloudflare/workers-types`   | MIT OR Apache-2.0 | sviluppo                                   | Tipi del runtime dei Worker                                         |
| `@nuxt/eslint`                | MIT               | sviluppo                                   | Regole ESLint per Nuxt                                              |
| `@nuxt/test-utils`            | MIT               | sviluppo                                   | Test dei componenti                                                 |
| `@playwright/test`            | Apache-2.0        | sviluppo                                   | Test nel browser                                                    |
| `@tailwindcss/vite`           | MIT               | build                                      | Tailwind CSS nel build                                              |
| `@types/node`                 | MIT               | sviluppo                                   | Tipi di Node per script e test                                      |
| `@vue/test-utils`             | MIT               | sviluppo                                   | Test dei componenti                                                 |
| `aws4fetch`                   | MIT               | sviluppo                                   | Firma delle richieste S3 di `yarn media:sync --remote`              |
| `eslint`                      | MIT               | sviluppo                                   | Controllo del codice                                                |
| `happy-dom`                   | MIT               | sviluppo                                   | Browser simulato per i test dei componenti                          |
| `lefthook`                    | MIT               | sviluppo                                   | Hook git (gitleaks, formattazione, messaggi, tipi al push)          |
| `prettier`                    | MIT               | sviluppo                                   | Formattazione                                                       |
| `sharp`                       | Apache-2.0        | sviluppo                                   | Varianti delle immagini in `yarn media:sync` (vedi nota su libvips) |
| `tailwindcss`                 | MIT               | build                                      | CSS                                                                 |
| `typescript`                  | Apache-2.0        | sviluppo                                   | Controllo dei tipi                                                  |
| `vite`                        | MIT               | build                                      | Bundler usato da Nuxt e Vitest                                      |
| `vitest`                      | MIT               | sviluppo                                   | Test unitari                                                        |
| `vue-tsc`                     | MIT               | sviluppo                                   | Controllo dei tipi dei componenti                                   |
| `wrangler`                    | MIT OR Apache-2.0 | sviluppo                                   | Worker locale, prova di deploy, deploy                              |

Programmi esterni, non installati da `yarn`: **Mailpit** (MIT) e **gitleaks** (MIT), solo in sviluppo e in CI.

**sharp e libvips.** `sharp` è Apache-2.0, ma per funzionare scarica una copia già compilata di **libvips**, che è **LGPL-3.0-or-later** (pacchetti `@img/sharp-libvips-*`). La usa solo `yarn media:sync`, sul computer di chi prepara le immagini: non entra nel Worker né nei file pubblicati, quindi il sito non distribuisce codice LGPL. Se un giorno sharp dovesse girare su un server o essere ridistribuito, gli obblighi della LGPL (poter sostituire la libreria, citarne la licenza) andrebbero rivalutati.

**`disposable-email-domains-js`** è un elenco di dati rilasciato nel pubblico dominio (CC0-1.0): nessun obbligo. Entra nel Worker solo con `blockDisposable: true`.

Una dipendenza nuova: licenza libera (MIT, Apache-2.0, BSD, ISC o simili), mantenuta, senza script di installazione, e una riga nella tabella giusta: qui se è della base, in [DIPENDENZE-PROGETTO.md](DIPENDENZE-PROGETTO.md) se è di un progetto.
