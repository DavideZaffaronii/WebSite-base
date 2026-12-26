# Creare un nuovo sito

Lista completa per ogni nuovo cliente, dall'inizio alla pubblicazione. I passi sono in ordine: quelli più avanti hanno bisogno dei precedenti.

- **[Tu]**: lo fa il titolare o chi gestisce gli account. Un agente AI prepara tutto il resto e si ferma ([AGENTS.md](../AGENTS.md#quando-fermarsi-e-chiedere)).
- **Password, chiavi e token non si scrivono mai in chat**, né a una persona né a un agente AI. Dove serve inserirne uno c'è il comando che lo chiede direttamente a te.
- Tempi da mettere in conto: il dominio può impiegare fino a un giorno per diventare attivo, i testi legali vanno fatti leggere a un professionista. Inizia da quelli.

## Cosa serve prima di iniziare

- [ ] Visura camerale recente, email, PEC e telefono del cliente
- [ ] Accesso al pannello di chi ha venduto il dominio
- [ ] Logo, colori, font (con licenza) e immagini con i relativi diritti
- [ ] Testi in italiano e in inglese
- [ ] Una casella email che riceverà i messaggi del form
- [ ] Un professionista (legale o DPO) che leggerà i testi legali
- [ ] Un password manager, ad esempio [Bitwarden](https://bitwarden.com)

## 1. Creare la repository

Ci sono due strade. **Usa la prima** se vuoi che il sito riceva le correzioni fatte al template in futuro.

|                                            | Clone con il template come remote | "Use this template" di GitHub           |
| ------------------------------------------ | --------------------------------- | --------------------------------------- |
| Storia del template                        | Conservata                        | Assente: si parte da un solo commit     |
| Aggiornamenti dal template con `git merge` | **Sì**                            | No: ogni correzione va ricopiata a mano |
| Adatta a                                   | Siti da mantenere nel tempo       | Prove, siti che non verranno aggiornati |

### Con il clone (consigliato)

1. **[Tu]** Su [github.com/new](https://github.com/new) crea una repository **privata** e **vuota**: nome del sito, nessuna spunta su README, `.gitignore` o licenza.
2. **[Tu]** Nel terminale, nella cartella in cui tieni i progetti. **Non** una cartella sincronizzata con iCloud, Dropbox o simili (sul Mac spesso lo sono Scrivania e Documenti): i file di `node_modules` si rovinano.

   ```sh
   git clone <indirizzo di WebSite-base> sito-cliente
   cd sito-cliente
   git remote rename origin template
   git remote set-url --push template NESSUNA
   git remote add origin <indirizzo della repository nuova>
   git push -u origin main
   ```

   La riga con `NESSUNA` impedisce di pubblicare per sbaglio sul template. L'indirizzo di una repository si copia dal pulsante verde **Code** della sua pagina su GitHub.

Per ricevere gli aggiornamenti, con l'albero git pulito:

```sh
git fetch template
git merge template/main
yarn install
yarn lint && yarn typecheck && yarn test && yarn test:e2e
```

Come risolvere i conflitti: [BASE-COMUNE.md](BASE-COMUNE.md#aggiornare-una-derivata) per i file che arrivano dalla base, [FILE-DEL-TEMPLATE.md](FILE-DEL-TEMPLATE.md) per quelli aggiunti da questo template. Sono pochi se si modificano solo i file di progetto e, negli altri, solo i punti che i due documenti indicano. Due casi frequenti: in un conflitto su `test/e2e/static-site.spec.ts` tieni la versione del template (`git checkout --theirs <file>`) e riapplica i tuoi selettori; nei due test della homepage segnaposto, che sono file di progetto, tieni la tua.

Un aggiornamento può portare una versione nuova della base. Dopo il merge leggi, in [BASE-COMUNE.md](BASE-COMUNE.md#aggiornare-una-derivata), le sezioni "Una volta sola" delle versioni che hai attraversato: un controllo nuovo può fermarsi su ciò che il sito ha già, e qualche passo va fatto a mano, come la regola contro i bot del [passo 11](#11-protezione-dagli-abusi) per un sito già online.

### Con "Use this template"

**[Tu]** Pagina di `WebSite-base` su GitHub → **Use this template** → **Create a new repository** → privata. Poi `git clone` della repository nuova. Il pulsante compare solo se in `WebSite-base` è attiva la spunta **Settings → Template repository**.

### Primo avvio

Strumenti da installare una volta sola: [README.md](../README.md#primo-avvio). Poi le dipendenze, i segreti di sviluppo casuali con le immagini di prova, e il browser dei test. `yarn install` attiva anche i controlli di git: da lì ogni commit passa da formato, regole del codice e ricerca di segreti, e ogni `git push` esegue prima `yarn typecheck` ([hook git](BASE-COMUNE.md#hook-git)).

```sh
yarn install
yarn setup:dev
yarn playwright install chromium
```

In un secondo terminale `mailpit` riceve le email di prova. Infine `yarn dev` apre il sito su <http://localhost:3000>.

## 2. Nome del Worker e dati del sito

1. `site/site.ts`:
   - `projectName`: nome che compare nel sito;
   - `workerName`: nome del Worker su Cloudflare, in minuscolo con trattini, es. `rossi-sito`. **Diverso da quello di ogni altro sito dello stesso account**: con lo stesso nome il deploy sostituirebbe l'altro sito;
   - `domain`: dominio principale senza `https://`, es. `www.rossi.it`;
   - `email.sender`: nome e indirizzo del mittente, su un sottodominio dedicato, es. `noreply@mail.rossi.it` ([passo 9](#9-email-brevo));
   - `themeColor`: colore della barra del browser sul telefono;
   - `mediaDomain`: dominio delle immagini, es. `media.rossi.it` ([passo 8](#bucket-delle-immagini)). Compilandolo ora, le immagini non si vedono finché non le pubblichi: puoi lasciarlo per dopo.
2. `wrangler.jsonc`, in tutti e tre i blocchi (locale, `production`, `preview`):
   - `name`: `rossi-sito-local`, `rossi-sito`, `rossi-sito-preview`;
   - `bucket_name`: es. `rossi-sito-media-local`, `rossi-sito-media`, `rossi-sito-media-preview`;
   - `namespace_id` di `ratelimits`: un numero **nuovo e diverso in ognuno dei tre blocchi**, anche se questo è il primo sito. Ogni sito nato dal template parte con gli stessi tre: lasciandoli, due siti nello stesso account condividerebbero i contatori, e chi scrive molto a uno bloccherebbe il form dell'altro. Per averne uno a caso esegui `node -p "crypto.randomInt(1e8, 1e9)"`, tre volte ([come controllare quelli già usati](DEPLOY.md#scegliere-i-namespace_id));
   - `routes` di `production`: il valore di `domain`.
3. `package.json`: `name` e `description`. Poi `yarn install`, che aggiorna `yarn.lock`.
4. `yarn setup:dev` ricrea le immagini di prova nel bucket locale con il nome nuovo.
5. `yarn format`, perché con un numero più lungo la riga può andare a capo. Poi `yarn lint`: controlla che `site/` e `wrangler.jsonc` coincidano ed elenca i valori del template rimasti in `production` e `preview` (nomi dei Worker, dominio, `bucket_name`, `namespace_id`), con il punto in cui si trovano e cosa scrivere al loro posto. Gli stessi valori bloccano anche `yarn build`. Quelli rimasti nel blocco locale li segnala `yarn test`.
6. Fai un commit. Da qui in poi conviene farne uno alla fine di ogni passo: `yarn deploy` pubblica solo ciò che è in un commit ([passo 13](#13-pubblicare)).

L'elenco dei valori da non tenere è in `site/template.ts`: **lascialo com'è**, anche quando `yarn lint` propone di aggiungervi o togliervi un valore. Quel messaggio è per chi mantiene il template, e compare se hai cambiato i valori di `wrangler.jsonc` ma non `workerName`: l'ultima riga dello stesso elenco dice di scegliere il nome.

**Cambia `workerName` per primo.** Finché è `website-base` i valori del template sono ammessi e `yarn lint` non li elenca. Con i dati aziendali veri (`isExample: false`, [passo 3](#3-dati-aziendali)) `yarn build` si ferma finché il nome è quello: il deploy sostituirebbe il Worker del template.

Due cose che questi comandi non possono dirti:

- quali numeri, bucket e nomi usano gli **altri** siti dell'account: vanno controllati a mano ([per i numeri](DEPLOY.md#scegliere-i-namespace_id));
- un mittente rimasto quello di esempio (`email.sender`) si scopre solo all'[invio di prova](#14-verifica-finale), perché quel dominio non esiste.

## 3. Dati aziendali

`site/company.ts`: sostituisci **tutti** i dati di esempio, copiandoli dalla visura, e imposta `isExample: false`. I campi obbligatori dipendono dalla forma giuridica; se ne manca uno o la partita IVA è sbagliata, il build dice quale. Dove vanno mostrati: [CHECKLIST-LEGALE.md](CHECKLIST-LEGALE.md#informazioni-obbligatorie).

## 4. Pagine e grafica

- **Colori, font e raggi**: solo in `app/assets/css/main.css`, blocco `@theme`. I font vanno in `public/fonts/` come `.woff2`, mai da Google Fonts o altri siti.
- **Favicon**: `public/favicon.ico` è un quadrato grigio provvisorio. **Sostituiscilo con quello del cliente**, con lo stesso nome: è l'icona che si vede nella scheda del browser e nei risultati di ricerca. Se lo togli, ogni visita consuma una richiesta del Worker.
- **Pagine**: un file in `app/pages/`, sempre con i due percorsi:

  ```vue
  <script setup lang="ts">
  definePageMeta({ i18n: { paths: { it: '/servizi', en: '/services' } } })

  const { t } = useI18n()
  useSeoMeta({ title: () => t('services.title'), description: () => t('services.description') })
  </script>

  <template>
    <main>
      <h1>{{ t('services.title') }}</h1>
    </main>
  </template>
  ```

  I testi vanno in `i18n/locales/it/project.json` e `i18n/locales/en/project.json`, con le stesse chiavi. Titolo e descrizione sono obbligatori: `yarn test:e2e` li pretende in ogni pagina, insieme a un solo `<h1>` con del testo e a un titolo diverso da quello delle altre pagine. La pagina diventa da sola un file statico ed entra nella sitemap ([PAGINE-STATICHE.md](PAGINE-STATICHE.md)).

- **Titoli e descrizioni segnaposto**: in `project.json` di ogni lingua riscrivi `home.title`, `home.description`, `contact.title` e `contact.description`. Una chiave uguale a quella di `base.json` la sostituisce. Se te ne dimentichi, su Google il sito si chiama "Pagina segnaposto".
- **Anteprima nei social e nelle chat**: in `app/app.vue`, una volta per tutte le pagine. L'immagine si prepara come le altre ([passo 7](#7-immagini)), con il nome `anteprima` e larga almeno 1280 pixel, in proporzione 1,91:1 (es. 1280×670). **Preparala prima di aggiungere queste righe**: finché `anteprima` non è in `site/media.json` ogni pagina si ferma con un errore. L'indirizzo è completo solo con `mediaDomain` compilato, come i social richiedono:

  ```ts
  const preview = useMedia('anteprima')
  useSeoMeta({
    titleTemplate: (title) => (title ? `${title} · ${site.projectName}` : site.projectName),
    ogSiteName: site.projectName,
    ogType: 'website',
    ogImage: preview.url(1280),
    ogImageAlt: () => preview.alt.value,
    twitterCard: 'summary_large_image',
  })
  ```

  Titolo e descrizione dell'anteprima si aggiungono in ogni pagina, con `ogTitle` e `ogDescription` accanto a `title` e `description`.

- **Homepage** (`app/pages/index.vue`) e **pagina di errore** (`app/error.vue`) sono segnaposto: vanno rifatte. Nella homepage deve comparire la partita IVA. Per la pagina di errore leggi prima [come funziona il 404](PAGINE-STATICHE.md#pagina-404).
- **Footer** di ogni pagina: partita IVA, link a privacy, cookie policy, note legali e accessibilità (`useLegalLink('privacy')`).
- **Test da adattare**: `test/e2e/placeholder-pages.spec.ts` e `test/nuxt/placeholder-home.test.ts` descrivono la homepage segnaposto, con l'elenco dei dati aziendali e l'immagine di esempio. Riscrivili per quella vera, oppure elimina il secondo se la homepage non ha più quell'elenco: finché restano com'erano, `yarn test` e `yarn test:e2e` falliscono. `test/e2e/static-site.spec.ts` si aspetta che la pagina di errore abbia un `<main>` con dentro il titolo in un `<h1>` e il link alla homepage, e che nel 404 senza lingua ogni testo stia in un suo `<div lang="…">` con il link della sua lingua: se la struttura cambia adatta i selettori. Gli indirizzi della pagina contatti (`/it/contatti`, `/en/contact`) conviene non cambiarli: sono scritti lì, in `test/output/static-pages.test.ts` e in diversi test della base.
- **Telefono prima di tutto**: [MOBILE.md](MOBILE.md).
- **Vecchi indirizzi** di un sito che si rifà: [redirect](PAGINE-STATICHE.md#redirect), così chi li ha salvati e i motori di ricerca trovano le pagine nuove. Se finivano in `.php` o stavano sotto `/wp-content/`, come in un sito WordPress, tienine conto quando crei la regola contro i bot del [passo 11](#11-protezione-dagli-abusi), che li fermerebbe prima del redirect.

## 5. Testi legali

1. Crea le quattro pagine dichiarate in `legalPages` (`site/site.ts`) partendo dalle bozze: [legal-templates](legal-templates/README.md#creare-una-pagina). **Il build resta bloccato finché ne manca una**, in entrambe le lingue.
2. Se cambi un percorso, cambialo sia nella pagina sia in `legalPages`.
3. Apri ogni pagina e leggila. Se usi un componente per lingua, controlla il nome in `.nuxt/components.d.ts`: Nuxt toglie le parole ripetute, quindi `app/components/legal/LegalNoticeIt.vue` si usa come `<LegalNoticeIt>`. Con il nome sbagliato il build riesce ma la pagina esce **vuota**. `yarn test:e2e` se ne accorge solo se nel componente c'è anche il titolo `<h1>`: per questo le pagine vanno aperte.
4. **[Tu]** Fai leggere i testi al legale o al DPO, e fatti confermare i tempi di conservazione. Nessun `{{…}}`, `[DA COMPLETARE …]` o `[DA VERIFICARE …]` deve restare nel sito. Sugli ultimi due `yarn build` si ferma, dice in quale file del risultato li ha trovati e cancella ciò che aveva costruito; un `{{…}}` e una nota `<!-- NOTA: … -->` non li controlla nessuno ([segnaposto](legal-templates/README.md#segnaposto)): per questo le pagine vanno rilette.

## 6. Cookie

Con i soli cookie tecnici non c'è banner e non devi fare nulla. Se il cliente vuole statistiche, mappe, video o chat, per **ognuno** segui [COOKIE.md](COOKIE.md#aggiungere-un-servizio-di-terze-parti): dichiarazione in `site/site.ts`, cookie in `site/cookies.ts` con testi IT/EN, caricamento solo dopo il consenso, link "Preferenze cookie" in ogni pagina, informative aggiornate.

Per gli script ogni dominio va scritto **per intero**: `yarn lint` e il build rifiutano i jolly (`https://*.dominio`), anche quando li suggerisce la documentazione del servizio. Scritto per intero non basta sempre: rifiutano anche i domini su cui chiunque può pubblicare un file, come `cdn.jsdelivr.net`, `unpkg.com` o `storage.googleapis.com`. Lo script va portato nel sito, con `yarn add` o in `public/` ([cosa fare](COOKIE.md#un-dominio-su-cui-pubblica-chiunque)). Per una mappa usa quella incorporata in un `<iframe>`: l'API JavaScript di Google Maps chiede permessi che il sito non concede ([alternative ed esempio](COOKIE.md#un-servizio-che-chiede-un-jolly)).

## 7. Immagini

1. Metti gli originali in `media/` (git la ignora: tienine una copia altrove).
2. `yarn media:sync` le prepara e le carica nel bucket **locale**.
3. In `site/media.json` scrivi `alt` in italiano e in inglese, oppure `"decorative": true`.
4. Si mostrano solo con `<MediaImage>`.
5. Togli da `site/media.json` l'immagine `esempio` quando nessuna pagina la usa più.

Dettagli: [IMMAGINI.md](IMMAGINI.md#aggiungere-unimmagine).

## 8. Cloudflare

### Account e dominio

**[Tu]** Account, verifica in due passaggi, dominio e _nameserver_: [DEPLOY.md, passo 1](DEPLOY.md#1-account-e-dominio). Prima di cambiare i _nameserver_ controlla che i record della posta del cliente siano stati copiati, altrimenti le sue email smettono di arrivare. Poi collega il computer: [passo 3](DEPLOY.md#3-accesso-dal-computer).

### Bucket delle immagini

1. **[Tu]** Crea il bucket con il nome scritto nel blocco `production` di `wrangler.jsonc`. La giurisdizione UE si sceglie solo adesso, non si può cambiare dopo:

   ```sh
   npx wrangler r2 bucket create <nome-bucket> --jurisdiction eu
   ```

   La prima volta R2 va attivato nella dashboard e Cloudflare chiede un metodo di pagamento, anche per restare nella quota gratuita. Se, creato il bucket, Wrangler propone di aggiungerlo a `wrangler.jsonc`, rispondi di no: nel file c'è già.

2. **[Tu]** Collega il dominio (es. `media.rossi.it`) e aggiungi l'intestazione `nosniff`: [IMMAGINI.md](IMMAGINI.md#bucket-e-dominio).
3. `site/site.ts`: `mediaDomain: 'media.rossi.it'`. Il build resta bloccato finché manca.
4. **[Tu]** Crea le credenziali e scrivile in `.env` **con il tuo editor**: [IMMAGINI.md](IMMAGINI.md#credenziali-per-pubblicare).
5. **[Tu]** Pubblica: `yarn media:sync --remote --dry-run` mostra cosa farebbe, `yarn media:sync --remote` lo fa.

### Token per il deploy da GitHub

**[Tu]** Facoltativo. Se pubblichi dal tuo computer basta `npx wrangler login` e non serve nessun token. Per pubblicare da GitHub: [DEPLOY.md](DEPLOY.md#deploy-da-github-actions-facoltativo), **dopo** il primo deploy a mano.

## 9. Email (Brevo)

**[Tu]** Segui [FORM-CONTATTO.md, "Configurare Brevo"](FORM-CONTATTO.md#configurare-brevo):

1. account intestato al cliente, con verifica in due passaggi. Il limite gratuito (300 email al giorno) è per account: non condividerlo tra clienti;
2. dominio mittente dedicato (es. `mail.rossi.it`), con i record **DKIM**, **SPF** (se Brevo lo indica) e **DMARC** in Cloudflare → DNS, nuvola grigia;
3. mittente uguale a `email.sender` di `site/site.ts`;
4. chiave API limitata alle email transazionali. Brevo la mostra **una volta sola**: inseriscila subito con il terzo comando del [passo 12](#12-segreti-di-produzione), `npx wrangler secret put BREVO_API_KEY --env production`;
5. blocco degli IP sconosciuti **disattivato**, altrimenti nessuna email parte;
6. contratto sul trattamento dei dati accettato e archiviato.

## 10. Form di contatto

- **Destinatario**: `email.contactRecipient` in `site/site.ts`. Con `null` i messaggi arrivano all'email di `site/company.ts`.
- **Risposta automatica**: `email.autoReply`, spenta. Decidi con il cliente **dopo** aver letto [i rischi](ANTI-ABUSO.md#risposta-automatica): chiunque potrebbe far arrivare email dal suo dominio a un'altra persona. Nel dubbio lasciala spenta.
- **Grafica**: parti da `app/pages/contact.vue` e tieni tutti i collegamenti con `useContactForm()` elencati in [FORM-CONTATTO.md](FORM-CONTATTO.md#costruire-la-grafica), compreso l'avviso `<noscript>` con email e telefono. La logica non si copia né si riscrive.
- Se cambi etichette o struttura, in `test/e2e/contact.spec.ts` e `test/e2e/static-site.spec.ts` adatta **solo** i selettori, mai ciò che il test verifica.

## 11. Protezione dagli abusi

1. `site/limits.ts`: i valori predefiniti vanno bene per un sito piccolo. Cambiali se dallo stesso ufficio o evento scrivono in molti (`contactPerIp`), o se il cliente ha un piano Brevo a pagamento (`email.dailyCap`): [ANTI-ABUSO.md](ANTI-ABUSO.md#regolare-i-limiti).
2. **[Tu]** Dopo il primo deploy, crea la **regola WAF** su `/api/`: [passi nella dashboard](ANTI-ABUSO.md#regola-waf).
3. **[Tu]** Dopo il primo deploy, crea anche la **regola contro i bot che cercano falle** (`/wp-login.php`, `/.env`…): [passi nella dashboard](ANTI-ABUSO.md#regola-waf-contro-i-bot-che-cercano-falle). In un sito vetrina le pagine sono file, ma un indirizzo che non esiste, chiesto da un bot, arriva al Worker e consuma la stessa quota del form ([chi risponde](PAGINE-STATICHE.md#chi-risponde)): questa regola ferma i più battuti prima del Worker. Se rediriggi vecchi indirizzi che la regola comprende (`.php`, `/wp-content/…`), togli la riga che li riguarda.
4. **[Tu]** **Bot Fight Mode**: lascialo spento. Aggiunge alle pagine uno script che la CSP blocca, con un errore in console su ogni pagina. Pro e contro: [ANTI-ABUSO.md](ANTI-ABUSO.md#bot-fight-mode).
5. Dopo il deploy, [invio di prova](#14-verifica-finale).

## 12. Segreti di produzione

**[Tu]** Sono tre. I comandi li inseriscono direttamente in Cloudflare: le prime due chiavi non compaiono nemmeno sullo schermo, la terza si incolla quando il comando la chiede. **Non incollarla in chat.**

```sh
openssl rand -base64 32 | npx wrangler secret put ALTCHA_HMAC_KEY --env production
openssl rand -base64 32 | npx wrangler secret put LOG_HMAC_KEY --env production
npx wrangler secret put BREVO_API_KEY --env production
npx wrangler secret list --env production
```

L'ultimo comando deve mostrare i tre nomi. I valori non li mostra mai.

Se un valore finisce per sbaglio in una chat o in un commit: [SEGRETI.md](SEGRETI.md#se-un-segreto-è-stato-esposto).

## 13. Pubblicare

1. In `.github/workflows/ci.yml` togli il blocco `env` con `ALLOW_EXAMPLE_DATA` dal passo "Build": in un sito vero nasconderebbe pagine legali o immagini mancanti.
2. Controlla tutto, **senza** `ALLOW_EXAMPLE_DATA`:

   ```sh
   yarn lint && yarn typecheck && yarn test && yarn test:e2e
   yarn build
   yarn cf:check
   ```

   `yarn build` va **dopo** i test: `yarn test:e2e` rifà il build con le immagini locali, che non va pubblicato. Alla fine del build Nuxt suggerisce in inglese due comandi, uno per provare e uno per pubblicare: ignorali ([perché](DEPLOY.md#7-prova-generale-senza-pubblicare)).

3. **[Tu]** Decidi l'HSTS, **prima** del primo deploy: [DEPLOY.md, passo 2](DEPLOY.md#2-configurazione-del-progetto). Conta se `domain` è il dominio senza `www` e il cliente ha altri sottodomini che rispondono solo in HTTP: dopo il deploy i browser ricordano la regola per un anno.

4. Fai un commit di tutto ciò che è rimasto fuori. **`yarn deploy` pubblica solo ciò che è in un commit**: si rifiuta, prima di costruire, se nella cartella trova modifiche, file che git non conosce, o file che git ignora ma che finirebbero nel sito, come un `.DS_Store` lasciato dal Finder in `public/`. Il messaggio li elenca e dice come rimediare ([cosa controlla](DEPLOY.md#8-primo-deploy)). Gli originali in `media/`, `.env`, `.dev.vars` e le cartelle create dai comandi (`.output/`, `.nuxt/`, `.wrangler/`) non lo fermano.

5. **[Tu]** `yarn deploy`, dal terminale. Rifà il build e pubblica. Se nella shell o nei file `.env` c'è una variabile che cambierebbe il build o la destinazione si ferma prima e dice come toglierla ([quali](DEPLOY.md#8-primo-deploy)). Non collegare la repository a Workers Builds nella dashboard: lì [non funziona](DEPLOY.md#vie-di-pubblicazione-non-supportate).

   Al primo deploy Cloudflare crea il record DNS e il certificato del dominio. Prima elimina, in DNS → Records, un eventuale record con lo stesso nome.

   Vale a ogni pubblicazione successiva: prima un commit, poi `yarn deploy`.

6. **[Tu]** Impostazioni del dominio: [DEPLOY.md, passo 10](DEPLOY.md#10-impostazioni-del-dominio). Spegni Email Address Obfuscation, Web Analytics e Rocket Loader; accendi Always Use HTTPS; crea il redirect dal dominio senza `www` e le due regole WAF del [passo 11](#11-protezione-dagli-abusi), contro i bot e sulle raffiche verso `/api/`.

## 14. Verifica finale

- [ ] **[Tu]** [Invio di prova](DEPLOY.md#9-invio-di-prova) dal telefono, con la rete mobile: arriva l'email, non nello spam, con SPF, DKIM e DMARC superati; il quarto invio di seguito viene rifiutato
- [ ] [Verifica delle pagine statiche](DEPLOY.md#verifica-delle-pagine-statiche): i comandi `curl`, con il risultato atteso di ognuno
- [ ] **[Tu]** Regola contro i bot attiva: `curl -sI https://<dominio>/.env` risponde `403`, e `/it` risponde come prima ([la prova completa](ANTI-ABUSO.md#regola-waf-contro-i-bot-che-cercano-falle))
- [ ] Il sito aperto da un telefono vero, in entrambe le lingue
- [ ] Nessun errore nella console del browser, su ogni pagina
- [ ] Anteprima dei risultati di ricerca: titolo e descrizione giusti in ogni pagina
- [ ] **[Tu]** Sito registrato su [Google Search Console](https://search.google.com/search-console) e sitemap inviata: `https://<dominio>/sitemap_index.xml`. Per dimostrare che il sito è tuo scegli il record DNS (TXT) e aggiungilo in Cloudflare → DNS: non richiede modifiche al sito
- [ ] [CHECKLIST-LEGALE.md](CHECKLIST-LEGALE.md#prima-di-andare-online) completata
- [ ] **[Tu]** Avviso di consumo per R2: dashboard → Notifications → Add → Usage Based Billing
- [ ] Al cliente: chi rinnova il dominio, chi riceve i messaggi, per quanto tempo si conservano
