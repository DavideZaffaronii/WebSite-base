# WebSite-base

Template per **siti vetrina**: pagine statiche in Nuxt 4 su Cloudflare Workers, in italiano e inglese, con form di contatto, protezione dagli abusi, consenso ai cookie, immagini su Cloudflare R2 e documentazione legale. Senza account né database.

- **Ogni pagina è un file** creato al build: gratuito, senza limiti di visite, visibile anche se il Worker non risponde. Il Worker serve solo agli endpoint, come il form di contatto, e risponde ai bot che chiedono indirizzi inesistenti ([come funziona](docs/PAGINE-STATICHE.md)).
- **Niente grafica**: homepage, contatti e pagina di errore sono segnaposto senza stile, da costruire per ogni cliente.
- Deriva da `web-base`, la base comune con `WebApp-base` (web app con account e database), e ne riceve gli aggiornamenti: [docs/BASE-COMUNE.md](docs/BASE-COMUNE.md).

## Creare un nuovo sito

Guida completa, dai dati del cliente alla pubblicazione: **[docs/NUOVO-SITO.md](docs/NUOVO-SITO.md)**. Pubblicazione su Cloudflare: **[docs/DEPLOY.md](docs/DEPLOY.md)**.

La prima scelta è come copiare il template:

- **Clone, con il template tenuto come remote** (consigliato): il sito conserva la storia del template e ne riceve le correzioni con `git merge`, come fa questa repo con la base.

  ```sh
  git clone <indirizzo di WebSite-base> sito-cliente && cd sito-cliente
  git remote rename origin template
  git remote set-url --push template NESSUNA
  git remote add origin <indirizzo della repository del sito>
  ```

  La riga con `NESSUNA` impedisce di pubblicare per sbaglio sul template.

- **"Use this template"** su GitHub: più rapido, ma la repository nasce **senza storia**. `git merge` non può portare le correzioni del template: andrebbero ricopiate a mano, sito per sito.

## Stack

| Ambito        | Strumenti                                                      |
| ------------- | -------------------------------------------------------------- |
| Applicazione  | Nuxt 4, Vue 3, TypeScript, Tailwind CSS 4, Zod                 |
| Lingue, SEO   | @nuxtjs/i18n (`/it/`, `/en/`), @nuxtjs/sitemap, @nuxtjs/robots |
| Hosting       | Cloudflare: file statici, Worker, Durable Object, R2, Wrangler |
| Immagini      | @nuxt/image con varianti già pronte, sharp (solo sul computer) |
| Form ed email | ALTCHA, Brevo in produzione, Mailpit in locale                 |
| Cookie        | vanilla-cookieconsent                                          |
| Qualità       | ESLint, Prettier, Vitest, Playwright, gitleaks, lefthook       |

Tutto open source e gratuito, oppure nei piani gratuiti di Cloudflare e Brevo.

## Primo avvio

Servono quattro strumenti sul computer:

1. **Node.js 26**, la versione in `.nvmrc`. Con [nvm](https://github.com/nvm-sh/nvm): `nvm install` dalla cartella del progetto. Con [fnm](https://github.com/Schniz/fnm): `fnm use --install-if-missing`.
2. **Corepack**, che fornisce la versione giusta di Yarn. Da Node 25 non è più incluso e va installato a parte:

   ```sh
   npm install -g corepack@0.37.0
   corepack enable
   yarn -v
   ```

   L'ultimo comando deve rispondere `4.19.0`.

3. **Mailpit**, la casella di prova che cattura le email in locale: `brew install mailpit` (altri sistemi: [mailpit.axllent.org](https://mailpit.axllent.org/docs/install/)).
4. **gitleaks**, che impedisce di committare segreti: `brew install gitleaks` (altri sistemi: [github.com/gitleaks](https://github.com/gitleaks/gitleaks#installing)).

Poi installa le dipendenze e gli hook git, crea `.dev.vars` con segreti di sviluppo casuali e carica le immagini di prova:

```sh
yarn install
yarn setup:dev
```

In un secondo terminale avvia la casella di prova; le email si leggono su <http://localhost:8025>:

```sh
mailpit
```

Infine il sito, su <http://localhost:3000>:

```sh
yarn dev
```

Nessun segreto va scritto a mano: `yarn setup:dev` li genera senza mostrarli. Per provare il form senza Mailpit: `EMAIL_PROVIDER=console yarn dev`, che scrive l'email nel terminale.

## Comandi

| Comando           | Cosa fa                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `yarn setup:dev`  | Crea `.dev.vars` (se manca) e riempie il bucket locale delle immagini                                                   |
| `yarn dev`        | Server di sviluppo con aggiornamento immediato                                                                          |
| `yarn build`      | Build di produzione, con controllo dei tipi. Si blocca con dati di esempio (vedi sotto)                                 |
| `yarn preview`    | Esegue l'ultimo build sul Worker locale (Wrangler): è il comportamento più vicino alla produzione                       |
| `yarn deploy`     | Build e pubblicazione in produzione. Solo seguendo [docs/DEPLOY.md](docs/DEPLOY.md)                                     |
| `yarn media:sync` | Prepara e carica le immagini di `media/` ([docs/IMMAGINI.md](docs/IMMAGINI.md))                                         |
| `yarn cf:types`   | Rigenera i tipi dei binding dopo una modifica a `wrangler.jsonc`                                                        |
| `yarn cf:check`   | Prova di deploy per ogni ambiente, senza account: configurazione, tipi e peso del Worker. Richiede un build             |
| `yarn lint`       | ESLint, Prettier e coerenza tra `site/` e `wrangler.jsonc`                                                              |
| `yarn format`     | Corregge formattazione ed errori semplici                                                                               |
| `yarn typecheck`  | Controllo dei tipi                                                                                                      |
| `yarn test`       | Test unitari                                                                                                            |
| `yarn test:e2e`   | Build, test sull'output compilato e test nel browser sul Worker locale. Prima volta: `yarn playwright install chromium` |

`yarn test:e2e` è autosufficiente: prepara i segreti di sviluppo, fa due build, avvia Mailpit (se non è già in ascolto), i finti servizi esterni e tre Worker, poi ferma ciò che ha avviato. Con `--skip-build` riusa l'ultimo build; gli altri argomenti vanno a Playwright. Log e stato in `.wrangler/e2e/`.

### Dati di esempio

`site/company.ts` contiene dati fittizi e le pagine legali non esistono ancora: `yarn dev` avvisa, `yarn build` **si blocca**. È voluto, perché un sito vero non vada online con dati inventati. Solo per provare il template:

```sh
ALLOW_EXAMPLE_DATA=true yarn build
```

## Differenze tra `yarn dev` e il sito vero

`yarn dev` è comodo ma crea le pagine a ogni visita, invece di usare i file del build, e non esegue il Worker. In particolare:

- **le pagine non sono statiche**: un errore di prerender, un link rotto o una pagina irraggiungibile si vedono solo con `yarn build`; il 404 statico e i redirect eseguiti da Cloudflare (`_redirects`) solo con `yarn preview`;
- **i limiti anti-abuso stanno in memoria**: stessa logica, ma si azzerano a ogni riavvio. Il binding del Durable Object c'è, ma ogni chiamata fallisce, perché la classe la esporta il Worker, che lì non gira: vale anche per i Durable Object del progetto. Il controllo delle raffiche, che sta nello stesso Worker, è spento;
- **le intestazioni di sicurezza e la CSP non sono attive**.

Prima di considerare finita una modifica a pagine, endpoint, script o intestazioni, provala con `yarn build` e `yarn preview`, oppure con `yarn test:e2e`.

## Porte

Tutte modificabili con variabili d'ambiente, così due progetti possono girare insieme sullo stesso computer.

| Variabile                       | Default                       | A cosa serve                                 |
| ------------------------------- | ----------------------------- | -------------------------------------------- |
| `DEV_PORT`                      | 3000                          | `yarn dev`                                   |
| `WRANGLER_PORT`                 | 8787                          | `yarn preview` e Worker principale degli e2e |
| `WRANGLER_INSPECTOR_PORT`       | 9229                          | Inspector di Wrangler                        |
| `MAILPIT_HTTP_PORT`             | 8025                          | Mailpit, interfaccia web e API               |
| `MAILPIT_SMTP_PORT`             | 1025                          | Mailpit, SMTP                                |
| `FAKE_SERVICES_PORT`            | 8795                          | Finti DNS e Brevo degli e2e                  |
| `E2E_VARIANT_PORT`              | `WRANGLER_PORT` + 1           | Worker con configurazione alternativa        |
| `E2E_PRODUCTION_PORT`           | `WRANGLER_PORT` + 2           | Worker con configurazione di produzione      |
| `E2E_VARIANT_INSPECTOR_PORT`    | `WRANGLER_INSPECTOR_PORT` + 1 | Inspector del precedente                     |
| `E2E_PRODUCTION_INSPECTOR_PORT` | `WRANGLER_INSPECTOR_PORT` + 2 | Inspector del precedente                     |

Esempio: su queste porte i test avviano anche una propria istanza di Mailpit, separata da quella predefinita.

```sh
WRANGLER_PORT=8887 WRANGLER_INSPECTOR_PORT=9329 MAILPIT_HTTP_PORT=8125 \
  MAILPIT_SMTP_PORT=1125 FAKE_SERVICES_PORT=8895 yarn test:e2e
```

## Cartelle

| Cartella   | Contenuto                                                                           |
| ---------- | ----------------------------------------------------------------------------------- |
| `site/`    | **Configurazione del progetto**: azienda, sito, cookie, sicurezza, limiti, immagini |
| `app/`     | Pagine, composable, plugin, stile                                                   |
| `server/`  | Endpoint del Worker, email, protezione dagli abusi, Durable Object                  |
| `shared/`  | Codice usato sia dal browser sia dal server                                         |
| `i18n/`    | Testi IT/EN: `base.json` della base, `project.json` del progetto                    |
| `modules/` | Moduli Nuxt che leggono `site/` e adattano il build a Cloudflare                    |
| `scripts/` | Comandi `yarn …`                                                                    |
| `test/`    | Test unitari, sull'output compilato ed e2e                                          |
| `docs/`    | Documentazione e template legali                                                    |
| `media/`   | Immagini originali, **esclusa da git**                                              |

## Documentazione

| File                                                    | Quando serve                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| [docs/NUOVO-SITO.md](docs/NUOVO-SITO.md)                | Tutti i passi per un nuovo cliente                                 |
| [docs/PAGINE-STATICHE.md](docs/PAGINE-STATICHE.md)      | Prerender, 404, redirect; aggiungere una pagina dinamica           |
| [AGENTS.md](AGENTS.md)                                  | Regole per chi sviluppa, persona o AI                              |
| [docs/BASE-COMUNE.md](docs/BASE-COMUNE.md)              | Cosa appartiene alla base e come aggiornare le repo derivate       |
| [docs/FILE-DEL-TEMPLATE.md](docs/FILE-DEL-TEMPLATE.md)  | Cosa appartiene a questo template, per un sito che ne nasce        |
| [docs/DEPLOY.md](docs/DEPLOY.md)                        | Pubblicazione su Cloudflare, passo per passo                       |
| [docs/SEGRETI.md](docs/SEGRETI.md)                      | Chiavi e token: dove si ottengono, dove vanno, come si ruotano     |
| [docs/IMMAGINI.md](docs/IMMAGINI.md)                    | Aggiungere e pubblicare immagini                                   |
| [docs/FORM-CONTATTO.md](docs/FORM-CONTATTO.md)          | Costruire la grafica del form, aggiungere campi, configurare Brevo |
| [docs/ANTI-ABUSO.md](docs/ANTI-ABUSO.md)                | Proteggere un endpoint, regolare i limiti, reagire a un attacco    |
| [docs/EMAIL.md](docs/EMAIL.md)                          | Template email, Mailpit, cambio di provider                        |
| [docs/COOKIE.md](docs/COOKIE.md)                        | Consenso e servizi di terze parti                                  |
| [docs/MOBILE.md](docs/MOBILE.md)                        | Linee guida per la grafica mobile                                  |
| [docs/CHECKLIST-LEGALE.md](docs/CHECKLIST-LEGALE.md)    | Informazioni obbligatorie e controlli prima di andare online       |
| [docs/legal-templates/](docs/legal-templates/README.md) | Bozze di privacy, cookie policy, note legali, accessibilità        |

## Avvertenza legale

I testi e le indicazioni legali di questa repository sono un punto di partenza, non una consulenza. **Prima di pubblicare un sito vanno verificati da un legale o da un DPO.**
