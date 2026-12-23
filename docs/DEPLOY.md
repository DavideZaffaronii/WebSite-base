# Pubblicare su Cloudflare

Guida per il primo deploy di un progetto, in ordine. I passaggi nella dashboard e i comandi con le credenziali li fa il titolare: un agente AI prepara la configurazione e si ferma.

> **Cosa è già provato e cosa no.** Il template è stato provato solo in locale (Wrangler, servizi emulati) e con `wrangler deploy --dry-run`. Tutto ciò che richiede un account vero, compresi i passi di questa guida, va verificato al primo deploy: per questo il [passo 9](#9-invio-di-prova) non è facoltativo.

Regola per ogni comando `wrangler` che tocca Cloudflare: **sempre `--env production` o `--env preview`**.

## Quadro d'insieme

L'ordine conta: **il deploy si rifiuta di partire se mancano i segreti** (`secrets.required` in `wrangler.jsonc`), quindi i segreti vengono prima.

1. [Account e dominio](#1-account-e-dominio)
2. [Configurazione del progetto](#2-configurazione-del-progetto)
3. [Accesso dal computer](#3-accesso-dal-computer)
4. [Bucket delle immagini](#4-bucket-delle-immagini)
5. [Pubblicare le immagini](#5-pubblicare-le-immagini)
6. [Segreti di produzione](#6-segreti-di-produzione)
7. [Prova generale](#7-prova-generale-senza-pubblicare)
8. [Primo deploy](#8-primo-deploy)
9. [Invio di prova](#9-invio-di-prova)
10. [Impostazioni del dominio](#10-impostazioni-del-dominio)

## 1. Account e dominio

1. Crea un account su [dash.cloudflare.com](https://dash.cloudflare.com/sign-up) (gratuito) e attiva la verifica in due passaggi: My Profile → Authentication. Se hai già un account con altri progetti, decidi se usare quello: i limiti del piano gratuito valgono **per account**, non per sito.
2. Aggiungi il dominio: Account home → **Add a domain**, piano **Free**.
3. Cloudflare mostra due _nameserver_: inseriscili nel pannello di chi ti ha venduto il dominio, al posto di quelli attuali. **Prima** controlla che tutti i record DNS esistenti, soprattutto quelli della posta (MX, SPF, DKIM), siano stati copiati in Cloudflare → DNS → Records: altrimenti le email smettono di arrivare.
4. Aspetta che lo stato del dominio sia **Active** (da pochi minuti a 24 ore).

## 2. Configurazione del progetto

| File              | Cosa compilare                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------- |
| `site/company.ts` | Dati veri e `isExample: false`                                                           |
| `site/site.ts`    | `workerName`, `domain`, `mediaDomain`, `email`                                           |
| `wrangler.jsonc`  | `name` nei tre blocchi, `routes` di produzione, nomi dei bucket, `namespace_id`          |
| Pagine legali     | Tutte quelle dichiarate in `site/site.ts` ([legal-templates](legal-templates/README.md)) |

- **`namespace_id`** (blocco `ratelimits`) è un numero scelto da te, che deve essere **unico in tutto l'account**: con lo stesso numero, due siti condividerebbero i contatori delle raffiche. Ne servono tre per progetto, uno per blocco (locale, produzione, anteprima): la base usa 1000, 1001 e 1002, quindi ad esempio 2000, 2001 e 2002 per il secondo progetto, 3000, 3001 e 3002 per il terzo. Un altro contatore delle raffiche ne richiede altri tre.
- `yarn lint` controlla che `wrangler.jsonc` e `site/` coincidano.

## 3. Accesso dal computer

```sh
npx wrangler login     # si apre il browser: autorizza
npx wrangler whoami    # mostra account e Account ID
```

Con più account Cloudflare, indica quale usare (l'Account ID non è un segreto):

```sh
export CLOUDFLARE_ACCOUNT_ID=<Account ID>
```

`wrangler login` dà accesso a tutto l'account: usalo solo sul tuo computer. Quando hai finito, `npx wrangler logout`.

## 4. Bucket delle immagini

R2 va attivato una volta per account: dashboard → **R2 object storage**. Cloudflare chiede un metodo di pagamento anche per restare nella quota gratuita.

Bucket con dati nella UE. La giurisdizione si sceglie **solo alla creazione**; il nome è quello scritto in `wrangler.jsonc`:

```sh
npx wrangler r2 bucket create <nome-bucket> --jurisdiction eu
```

Poi il dominio pubblico e le credenziali per pubblicare: [IMMAGINI.md](IMMAGINI.md#preparare-la-produzione).

## 5. Pubblicare le immagini

```sh
yarn media:sync --remote --dry-run    # mostra cosa caricherebbe
yarn media:sync --remote
```

Va fatto **prima** del deploy a ogni aggiunta: il sito cerca subito le immagini nuove.

## 6. Segreti di produzione

I comandi, da eseguire nella cartella del progetto, sono in [SEGRETI.md](SEGRETI.md#inserire-i-segreti-in-produzione): `ALTCHA_HMAC_KEY`, `LOG_HMAC_KEY` e `BREVO_API_KEY`. Per l'ultimo serve prima [configurare Brevo](FORM-CONTATTO.md#configurare-brevo).

Al primo comando il Worker non esiste ancora: Wrangler ne crea uno vuoto con il nome giusto e ci mette il segreto. Con la pipe (`openssl … | …`) lo fa senza chiedere conferma.

```sh
npx wrangler secret list --env production    # tre nomi, nessun valore
```

> Se al deploy Wrangler rispondesse che il Worker non esiste e che i segreti non si possono impostare prima, il messaggio propone `--secrets-file`. È un'alternativa valida, ma il file conterrebbe segreti in chiaro: va creato fuori dalla repo e cancellato subito dopo.

## 7. Prova generale, senza pubblicare

```sh
yarn build
yarn cf:check
```

`yarn build` senza variabili aggiuntive è già un controllo: si ferma se restano dati di esempio o pagine legali mancanti. `yarn cf:check` simula il deploy di ogni ambiente **senza account**: verifica configurazione, tipi e peso del Worker. Non può verificare che bucket, segreti e dominio esistano davvero.

## 8. Primo deploy

```sh
yarn deploy
```

Esegue `yarn build` e `wrangler deploy --env production`. Prima controlla che nella shell, o nel file `.env`, non ci sia una variabile che cambia il build, e se c'è si ferma senza costruire e dice come toglierla (`unset …`):

- `ALLOW_EXAMPLE_DATA`, usata per provare il template, fa saltare i controlli: andrebbero online dati di esempio o un sito senza pagine legali;
- `BUILD_VARIANT`, `SITE_DIR`, `MEDIA_LOCAL`, `TEST`, `VITEST`, `NODE_ENV=test` e `DEBUG` servono ai test o alla diagnosi;
- `NUXT_…`, `NITRO_…`, `SERVER_PRESET` e `WRANGLER_BUILD_…` sostituiscono parti della configurazione, per esempio il dominio del sito. La configurazione sta in `site/` e in `wrangler.jsonc`;
- `VERCEL_ENV=preview`, oppure `CONTEXT=deploy-preview` o `branch-deploy` insieme a `NETLIFY=true`, fanno credere al build di essere un'anteprima di quei servizi: `robots.txt` vieterebbe tutto il sito ai motori di ricerca.

In `.env` le variabili dei primi tre punti fermano la pubblicazione comunque siano scritte, anche con il valore vuoto: cancella la riga.

Poi cancella `.output/`, così può andare online solo ciò che ha appena costruito. Per questo si pubblica **sempre con `yarn deploy`**, mai chiamando Wrangler a mano dopo un build fatto in altro modo.

In un solo passaggio Cloudflare:

- carica il Worker e i file statici;
- crea l'archivio dei contatori (il Durable Object `Limiter`, blocco `exports`): non c'è nulla da creare a mano;
- collega il limite delle raffiche (`ratelimits`) e il bucket;
- collega il dominio in `routes`: crea da solo il record DNS e il certificato. Non deve già esistere un record CNAME con lo stesso nome: se c'è, eliminalo prima.

Dopo il primo deploy il blocco `exports` non si può più sostituire con il vecchio `migrations`.

**Tornare indietro** dopo un deploy sbagliato: `npx wrangler rollback --env production`.

## 9. Invio di prova

Da fare al primo deploy e dopo ogni modifica a form, email o limiti. In un terminale lascia aperti i log:

```sh
npx wrangler tail --env production
```

1. Apri la pagina contatti dal telefono, con la rete mobile, e invia un messaggio usando un tuo indirizzo.
2. Deve comparire il messaggio di successo e arrivare l'email al destinatario del form, con "Rispondi" che scrive a chi ha compilato.
3. Controlla che non sia nello spam e che SPF, DKIM e DMARC risultino superati (Gmail: "Mostra originale").
4. Invia altre tre volte di seguito: la quarta deve essere rifiutata con l'invito ad aspettare.

Se il form risponde "servizio non disponibile" (`503`), il motivo è nei log:

| Nel log                                   | Causa                                                                                                                                             | Rimedio                                                                                                                                                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quota_store_error`                       | L'archivio dei contatori non risponde. Al primo deploy il sospetto è la **giurisdizione UE** dei Durable Object, che in locale non si può provare | In `site/limits.ts`, blocco `quotaStore`: `jurisdiction: null` e `locationHint: 'weur'`, poi `yarn deploy`. I contatori stanno di norma in Europa occidentale ma **senza garanzia**: aggiorna l'informativa privacy |
| `config_error`                            | Manca o non è valida la variabile indicata in `detail`. Con molte variabili insieme le righe sono più d'una                                       | [SEGRETI.md](SEGRETI.md)                                                                                                                                                                                            |
| `email_error` con `http_401` o `http_403` | Chiave di Brevo sbagliata, permessi insufficienti o blocco degli IP sconosciuti                                                                   | [Configurare Brevo](FORM-CONTATTO.md#configurare-brevo)                                                                                                                                                             |
| `email_error` con `http_400`              | Di solito il mittente non è verificato                                                                                                            | Dominio e mittente in Brevo devono coincidere con `email.sender` in `site/site.ts`                                                                                                                                  |

In tutti questi casi il form **fallisce in modo sicuro**: nessun messaggio risulta inviato per errore e chi scrive vede email e telefono.

## 10. Impostazioni del dominio

Alcune funzioni di Cloudflare modificano le pagine o aggiungono script. Vanno spente, perché vanno contro la CSP e la regola "nessuno script senza consenso":

| Funzione                  | Dove                                           | Valore                          | Perché                                                                                                                                                                             |
| ------------------------- | ---------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email Address Obfuscation | Security → Settings → Client-side abuse        | **Off**                         | Attiva di default: riscrive gli indirizzi email nelle pagine e aggiunge uno script ([fonte](https://developers.cloudflare.com/waf/tools/scrape-shield/email-address-obfuscation/)) |
| Web Analytics             | Analytics & Logs → Web Analytics → Manage site | **Disable**                     | Può aggiungere da sola uno script di statistiche ([fonte](https://developers.cloudflare.com/web-analytics/get-started/)). Per usarla davvero: [COOKIE.md](COOKIE.md)               |
| Rocket Loader             | Speed → Settings                               | **Off**                         | Riscrive gli script delle pagine                                                                                                                                                   |
| Bot Fight Mode            | Security → Settings → Bot traffic              | **Off**, salvo scelta contraria | Pro e contro in [ANTI-ABUSO.md](ANTI-ABUSO.md#bot-fight-mode)                                                                                                                      |
| Always Use HTTPS          | SSL/TLS → Edge Certificates                    | **On**                          | Porta su `https` chi scrive l'indirizzo senza                                                                                                                                      |

Poi:

1. **Dominio senza `www`.** Rules → Create rule → Redirect Rule, modello "Redirect from root to WWW". Se il dominio principale non ha già un record DNS, aggiungine uno con proxy attivo: tipo `AAAA`, nome `@`, valore `100::`.
2. **Regola di rate limiting**: [ANTI-ABUSO.md](ANTI-ABUSO.md#regola-waf).
3. **HSTS.** Il sito dichiara `max-age=31536000; includeSubDomains`: per un anno i browser apriranno **solo in HTTPS** anche tutti i sottodomini di quello usato. Se ne esiste uno senza HTTPS, modifica la regola in `site/security.ts` prima di pubblicare.
4. Verifica le intestazioni su [securityheaders.com](https://securityheaders.com) e che la console del browser non riporti errori.

## Deploy successivi

```sh
yarn media:sync --remote    # solo se ci sono immagini nuove
yarn deploy
```

## Ambiente di anteprima (facoltativo)

È un secondo Worker, con bucket, segreti e contatori propri. Serve a mostrare modifiche prima di pubblicarle; le pagine dicono ai motori di ricerca di non indicizzarle.

1. Crea il bucket `…-preview` (passo 4) e inserisci i tre segreti con `--env preview`.
2. `yarn deploy --env preview`. Vale lo stesso controllo della produzione: anche l'anteprima è su Internet, invia email vere e raccoglie i dati di chi scrive, quindi servono dati aziendali e pagine legali veri. Un sito ancora con i dati di esempio si mostra in locale, con `yarn preview`.
3. L'indirizzo è `https://<nome>-preview.<account>.workers.dev`. **Il form funziona solo con un dominio proprio**: indicalo in `previewDomain` (`site/site.ts`) e nelle `routes` del blocco `preview`, perché le richieste da `workers.dev` vengono rifiutate.

Le immagini arrivano comunque da `mediaDomain`, cioè dal bucket di produzione. Le email partono davvero: usa un destinatario di prova.

## Deploy da GitHub Actions (facoltativo)

Il template **non** pubblica nulla da solo. Per attivarlo:

1. **Primo deploy a mano** (passi 1–9): un token limitato a un Worker si può creare solo quando il Worker esiste.
2. **Token.** Dashboard → Manage Account → **Account API tokens** → Create Token. Scegli l'ambito dei **singoli Worker**, seleziona solo questo e il ruolo **Editor**; imposta una scadenza (es. un anno). Copre deploy, versioni e segreti di quel Worker, non la creazione o l'eliminazione. Non servono permessi su R2 ([fonte](https://developers.cloudflare.com/workers/authorization/workers/)).
   - Aggiungere o cambiare un dominio richiede anche _Zone → Workers Routes → Write_: più semplice farlo a mano dal computer.
   - La stessa pagina avverte che i domini personalizzati non supportano ancora del tutto i ruoli per singolo Worker. Se il deploy fallisse per i permessi, il ripiego è il ruolo Editor su tutti i Worker dell'account: più ampio, quindi da usare solo se necessario.
3. **Segreti su GitHub.** Repo → Settings → Secrets and variables → Actions → New repository secret: `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID`. Nient'altro: i segreti del Worker sono già su Cloudflare.
4. Crea `.github/workflows/deploy.yml`, copiando da `ci.yml` i passi di preparazione (stesse action, fissate allo SHA):

   ```yaml
   name: Deploy
   on: workflow_dispatch # solo a mano, dalla scheda Actions
   permissions:
     contents: read
   concurrency: deploy-production
   jobs:
     deploy:
       if: github.ref == 'refs/heads/main'
       runs-on: ubuntu-24.04
       steps:
         # checkout, Node, Corepack, yarn install --immutable: come in ci.yml
         # Un passo solo: `yarn deploy` si rifiuta se trova ALLOW_EXAMPLE_DATA o altre variabili che cambiano il build
         - run: yarn deploy
           env:
             CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
             CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
   ```

   Mai `pull_request_target`, e mai questi segreti nel workflow delle pull request.

Le immagini si pubblicano comunque dal computer: le credenziali R2 non vanno in CI.

## Limiti del piano gratuito

Valori letti sulla documentazione Cloudflare a dicembre 2026. Quelli giornalieri si azzerano a mezzanotte UTC e sono condivisi da tutti i progetti dell'account.

| Risorsa                     | Limite gratuito                                                         | Se si supera                                                           |
| --------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| File statici                | Nessun limite di richieste; 20.000 file per versione                    | —                                                                      |
| Worker                      | 100.000 richieste al giorno, 10 ms di CPU per richiesta, 3 MB compressi | Errore 1027 sulle pagine dinamiche e sul form; quelle statiche restano |
| Durable Object              | 100.000 richieste al giorno, 100.000 righe scritte, solo SQLite, 5 GB   | Il form risponde `503`                                                 |
| R2                          | 10 GB, 1 milione di scritture e 10 milioni di letture al mese           | **Si paga** l'eccedenza                                                |
| Image Transformations       | 5.000 trasformazioni uniche al mese (spente nella base)                 | Le nuove dimensioni non vengono generate                               |
| Log dei Worker              | 7 giorni al massimo, 500 MB al giorno                                   | I log in più si perdono                                                |
| Regole WAF di rate limiting | 1                                                                       | —                                                                      |

- **Rate Limiting binding**: la documentazione non dichiara né un costo né la disponibilità sul piano gratuito. Se il deploy lo rifiutasse, segnalalo prima di toglierlo: è il primo filtro contro le raffiche.
- **Consumo del form**: ogni apertura del form usa 1 richiesta al Worker e 2 al Durable Object; ogni invio 1 richiesta e di norma 4 al Durable Object, 6 con la risposta automatica (dettagli in [ANTI-ABUSO.md](ANTI-ABUSO.md#quanto-costa-un-invio)).
- Per R2 imposta un avviso di consumo: dashboard → Notifications → Add → Usage Based Billing.

## Privacy

Cloudflare è un fornitore statunitense che tratta dati per conto del titolare (indirizzi IP, contenuto delle richieste, file). Va quindi:

- **nominato nell'informativa privacy** e nell'elenco dei responsabili esterni (i template lo contengono già);
- accettato come responsabile del trattamento tramite il suo [Data Processing Addendum](https://www.cloudflare.com/cloudflare-customer-dpa/), di cui conservare una copia.

Per il trasferimento negli USA Cloudflare dichiara l'adesione al **Data Privacy Framework** e, in subordine, le clausole contrattuali standard. `[DA VERIFICARE]` La validità del Data Privacy Framework è oggetto di un ricorso davanti alla Corte di giustizia UE (causa **C-703/25 P**), ancora pendente a dicembre 2026: controlla lo stato della causa e l'[elenco degli aderenti](https://www.dataprivacyframework.org/list) prima di andare online.

Restano nella UE, per configurazione, le immagini (bucket R2) e i contatori anti-abuso (Durable Object). Le richieste passano invece dal data center Cloudflare più vicino a chi visita.

## Passi del progetto

Nella base non ce ne sono. Le repo derivate aggiungono qui i propri (database, altri bucket, attività pianificate).

### Verifica delle pagine statiche

Da fare dopo il primo deploy e ogni volta che cambia `assets` in `wrangler.jsonc`. Le regole descritte in [PAGINE-STATICHE.md](PAGINE-STATICHE.md#chi-risponde) sono provate **solo con Wrangler in locale**: questi comandi le confermano su Cloudflare. Non inviano email e non servono credenziali: la `POST` della riga 9 è vuota e, se arrivasse al Worker, verrebbe rifiutata.

Copia nel terminale, con il dominio vero:

```sh
SITO=https://www.azienda.example
prova() { curl -s -o /dev/null -D - "$@" | tr -d '\r' | grep -iE '^(HTTP|location|etag|cache-control)'; }
```

`etag` è il segno di un file: le pagine create dal Worker non ce l'hanno. Fa eccezione la riga 10, dove il Worker gira la risposta di Cloudflare: lì conta `no-store`, che solo lui può mettere.

| #   | Comando                                                         | Risultato atteso                                     |
| --- | --------------------------------------------------------------- | ---------------------------------------------------- |
| 1   | `prova $SITO/it`                                                | `200`, con `etag`                                    |
| 2   | `prova $SITO/`                                                  | `200`, con `etag`                                    |
| 3   | `prova $SITO/it/`                                               | `307`, `location: /it`                               |
| 4   | `prova $SITO/favicon.ico`                                       | `200`, con `etag`                                    |
| 5   | `prova $SITO/sitemap.xml`                                       | `307`, `location: /sitemap_index.xml`                |
| 6   | `prova -H 'Sec-Fetch-Mode: navigate' $SITO/it/prova-404`        | `404`, con `etag`: il file, senza Worker             |
| 7   | `prova $SITO/it/prova-404`                                      | `404`, **senza** `etag`: risponde il Worker          |
| 8   | `prova -H 'Sec-Fetch-Mode: navigate' $SITO/api/contact`         | `404`, con `etag`                                    |
| 9   | `prova -X POST -H 'Sec-Fetch-Mode: navigate' $SITO/api/contact` | `405`                                                |
| 10  | `prova $SITO/_nuxt/prova-404.js`                                | `404`, `cache-control: no-store`: risponde il Worker |

Le lingue del 404 e le intestazioni di sicurezza:

```sh
curl -s -H 'Sec-Fetch-Mode: navigate' $SITO/en/prova-404 | grep -o '<title>[^<]*'    # Page not found
curl -s -H 'Sec-Fetch-Mode: navigate' $SITO/prova-404 | grep -o '<title>[^<]*'       # tutte le lingue
for p in /it /it/ /it/prova-404 /favicon.ico /sitemap.xml; do    # 3 per ogni riga
  echo "$p $(curl -s -o /dev/null -D - -H 'Sec-Fetch-Mode: navigate' $SITO$p | grep -icE '^(content-security-policy|strict-transport-security|x-content-type-options):')"
done
```

Un indirizzo con due barre o una barra rovesciata non deve portare a un altro sito. In locale Wrangler risponde `307` con `location: /example.org/`; su Cloudflare può cambiare lo stato, ma una `location` non deve mai iniziare con `//`, con `/\` o con `https://example.org`:

```sh
prova --path-as-is -H 'Sec-Fetch-Mode: navigate' "$SITO//example.org/"
prova --path-as-is -H 'Sec-Fetch-Mode: navigate' "$SITO/\\example.org/"
# Se il sito ha un redirect con una parte variabile (`/blog/* /it/notizie/:splat`), anche:
prova --path-as-is "$SITO/blog//example.org"      # location: /it/notizie/…
```

Se un risultato è diverso:

- **una `location` che porta a `example.org`**: chiunque può preparare un link con il dominio del sito che apre un altro sito. Segnalalo subito e, finché non è risolto, togli i redirect con una parte variabile.
- **6 senza `etag`**: Cloudflare non sta usando il 404 statico. Il sito funziona lo stesso, ma ogni pagina inesistente conta nella quota.
- **7 con `etag`**: le richieste dei bot non arrivano al Worker. Per la quota è meglio.
- **10 con `immutable`**: il `404` di un file mancante resterebbe un anno nella cache dei browser. Segnalalo: [perché è un problema](PAGINE-STATICHE.md#lalternativa-run_worker_first).
- **1 o 2 senza `etag`**: controlla che nella dashboard non sia attiva una funzione che riscrive le pagine ([passo 10](#10-impostazioni-del-dominio)).

In ogni caso annota il risultato e correggi [PAGINE-STATICHE.md](PAGINE-STATICHE.md).
