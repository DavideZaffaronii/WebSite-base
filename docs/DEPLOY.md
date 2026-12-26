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

**Questo elenco è quello della base.** Un progetto con un database, altri bucket o attività pianificate ha passi in più, che si agganciano a quelli qui sopra: sono in [Passi del progetto](#passi-del-progetto), in fondo, e ognuno dice quando va fatto. **Leggili ora, prima di cominciare**: chi segue solo i passi 1–10 pubblica, per esempio, senza aver applicato le migrazioni del database. I due punti in cui si saltano più facilmente sono richiamati al [passo 4](#4-bucket-delle-immagini) e al [passo 8](#8-primo-deploy).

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

- **`namespace_id`** va cambiato in ogni progetto: [come sceglierlo](#scegliere-i-namespace_id).
- **I nomi dei bucket** vanno cambiati allo stesso modo. Se però il sito è già online con un bucket che `yarn lint` ora rifiuta, il nome nuovo non sposta le immagini: [segui quest'ordine](BASE-COMUNE.md#un-progetto-online-con-un-bucket-della-base).
- `yarn lint` controlla che `wrangler.jsonc` e `site/` coincidano. Se `workerName` è rimasto quello della base o del template, con `isExample: false` si ferma `yarn build`: il deploy sostituirebbe il Worker di un altro.
- **HSTS, da decidere prima di pubblicare.** Dal primo deploy il sito dichiara `Strict-Transport-Security: max-age=31536000; includeSubDomains` (`site/security.ts`): il browser di chi lo visita aprirà per un anno **solo in HTTPS** il nome scritto in `domain` e ogni nome che finisce con quello. Con `www.esempio.it` sono solo i nomi sotto `www`; con `esempio.it` sono **tutti i sottodomini**, anche quelli che con il sito non c'entrano (`intranet.esempio.it`, un vecchio gestionale). Se uno di questi risponde solo in HTTP, togli `; includeSubDomains` dalla regola prima del primo deploy: dopo, un browser che l'ha ricevuta la ricorda, e la correzione arriva solo a chi torna sul sito.

### Scegliere i `namespace_id`

Ogni elemento di `ratelimits` in `wrangler.jsonc` ha un `namespace_id`: un numero intero positivo, scritto tra virgolette, che scegli tu. Deve essere **unico in tutto l'account**: due Worker con lo stesso numero condividono i contatori delle raffiche ([fonte](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)), quindi le richieste a un sito consumano il limite dell'altro. Per Cloudflare è una configurazione ammessa: non contare su un errore al deploy.

Prima del primo deploy sostituisci tutti i numeri che trovi nel file, perché chi è partito dallo stesso template ha gli stessi. Ne serve uno diverso per ogni contatore e per ogni blocco, compresi i contatori aggiunti dal progetto.

1. **Generane uno a caso** per ogni punto in cui serve. Con nove cifre una coincidenza è molto improbabile, mentre le serie ordinate (1000, 2000…) vengono in mente a tutti:

   ```sh
   node -p "crypto.randomInt(1e8, 1e9)"
   ```

2. **Controlla quelli già usati nell'account.** Se hai sul computer tutti i progetti, basta cercarli nei loro `wrangler.jsonc`:

   ```sh
   grep -n namespace_id ../*/wrangler.jsonc
   ```

   Altrimenti serve l'[accesso](#3-accesso-dal-computer), e l'elenco dei Worker è nella dashboard, in **Workers & Pages**. Per ognuno il primo comando dà il `version_id` online, il secondo i suoi binding: cerca le voci con `"type": "ratelimit"`. Serve `--json`: senza, Wrangler non mostra il numero.

   ```sh
   npx wrangler deployments status --name <worker> --json
   npx wrangler versions view <version_id> --name <worker> --json
   ```

`yarn lint` rifiuta i numeri ripetuti in blocchi diversi dello stesso progetto e, se `workerName` non è più quello della base, i numeri, i bucket e i nomi dei Worker della base in produzione e in anteprima. Questi ultimi li rifiuta anche `yarn build`, quindi `yarn deploy`. In produzione e in anteprima il numero va scritto **con sole cifre e senza zeri iniziali**: `yarn lint` rifiuta ogni altra scrittura (`"01001"`, `"1e3"`, `"0x3E9"`, spazi, segni), perché Wrangler la passa com'è e come la legga Cloudflare non è documentato. Nei confronti lo stesso numero con zeri davanti, spazi, un `+` o `.0` conta comunque come quello. Il controllo comprende anche numeri, bucket e altri nomi del template da cui è nato il progetto, se il template [li ha dichiarati](BASE-COMUNE.md#un-template-e-i-progetti-che-ne-nascono): questi fermano anche `yarn build`. Nessun controllo può sapere quali usano gli altri progetti. Cambiare un numero dopo il deploy è sicuro: quel contatore riparte da zero.

Dopo aver sostituito i numeri esegui `yarn format`: con un numero più lungo la riga può dover andare a capo, e altrimenti `yarn lint` si ferma sulla formattazione di `wrangler.jsonc`.

## 3. Accesso dal computer

Il primo comando apre il browser, dove autorizzare; il secondo mostra l'account e il suo Account ID:

```sh
npx wrangler login
npx wrangler whoami
```

Con più account Cloudflare, indica quale usare (l'Account ID non è un segreto):

```sh
export CLOUDFLARE_ACCOUNT_ID=<Account ID>
```

`wrangler login` dà accesso a tutto l'account: usalo solo sul tuo computer. Quando hai finito, `npx wrangler logout`.

## 4. Bucket delle immagini

R2 va attivato una volta per account: dashboard → **R2 object storage**. Cloudflare chiede un metodo di pagamento anche per restare nella quota gratuita.

Ogni bucket elencato in `r2_buckets`, blocco `production` di `wrangler.jsonc`, va creato con il nome scritto lì (`bucket_name`). Quello delle immagini è il binding `MEDIA`, ed è l'unico della base. I dati stanno nella UE, e la giurisdizione si sceglie **solo alla creazione**:

```sh
npx wrangler r2 bucket create <nome-bucket> --jurisdiction eu
```

Se Wrangler, creato il bucket, propone di aggiungerlo a `wrangler.jsonc` (_Would you like Wrangler to add it on your behalf?_), **rispondi di no**: il bucket nel file c'è già, e lui lo scriverebbe una seconda volta, nel blocco sbagliato. Vale per ogni comando che crea una risorsa.

Se il progetto ha altri bucket, ripeti il comando per ognuno, con la giurisdizione scritta accanto al nome (nessuna opzione se non c'è). Database, code e ogni altra risorsa del progetto si creano ora: [Passi del progetto](#passi-del-progetto).

Solo per il bucket delle immagini servono poi il dominio pubblico e le credenziali per pubblicare: [IMMAGINI.md](IMMAGINI.md#preparare-la-produzione).

## 5. Pubblicare le immagini

Prima l'elenco di ciò che verrebbe caricato, poi il caricamento:

```sh
yarn media:sync --remote --dry-run
yarn media:sync --remote
```

Va fatto **prima** del deploy a ogni aggiunta: il sito cerca subito le immagini nuove.

## 6. Segreti di produzione

Vanno inseriti **tutti quelli elencati in `secrets.required`**, blocco `production` di `wrangler.jsonc`: nella base `ALTCHA_HMAC_KEY`, `LOG_HMAC_KEY` e `BREVO_API_KEY`, più quelli del progetto. I comandi, da eseguire nella cartella del progetto, sono in [SEGRETI.md](SEGRETI.md#inserire-i-segreti-in-produzione). Per `BREVO_API_KEY` serve prima [configurare Brevo](FORM-CONTATTO.md#configurare-brevo).

**Non tutti i segreti si creano allo stesso modo.** Quelli della base che si generano (`ALTCHA_HMAC_KEY`, `LOG_HMAC_KEY`) si possono rifare in ogni momento senza danno, quindi vanno da `openssl` a Cloudflare con una pipe e non restano da nessuna parte. Un segreto del progetto **da cui dipendono dati già salvati**, per esempio una chiave che cifra ciò che sta nel database, è un'altra cosa: perderlo vuol dire perdere quei dati, e con la pipe non ne resta una copia. Va generato, **salvato prima nel password manager**, e poi incollato quando Wrangler lo chiede: [come](SEGRETI.md#un-segreto-da-cui-dipendono-dati-già-salvati). Quali segreti del progetto sono di questo tipo lo dicono i [passi del progetto](#passi-del-progetto) e la tabella dei segreti del progetto in SEGRETI.md.

Al primo comando il Worker non esiste ancora: Wrangler ne crea uno vuoto con il nome giusto e ci mette il segreto. Con la pipe (`openssl … | …`) lo fa senza chiedere conferma.

Alla fine controlla che ci siano tutti:

```sh
npx wrangler secret list --env production
```

Mostra solo i nomi, mai i valori: confrontali con `secrets.required`.

> Se al deploy Wrangler rispondesse che il Worker non esiste e che i segreti non si possono impostare prima, il messaggio propone `--secrets-file`. È un'alternativa valida, ma il file conterrebbe segreti in chiaro: va creato fuori dalla repo e cancellato subito dopo.

## 7. Prova generale, senza pubblicare

```sh
yarn build
yarn cf:check
```

Alla fine del build Nuxt stampa due suggerimenti in inglese, `You can preview this build using …` e `You can deploy this build using …`, ognuno con un comando: **ignorali**. Per provare in locale c'è `yarn preview`. Il comando proposto per pubblicare chiama Wrangler senza indicare l'ambiente, e pubblicherebbe la configurazione locale: si pubblica solo con `yarn deploy`, al [passo 8](#8-primo-deploy).

`yarn build` senza variabili aggiuntive è già un controllo: si ferma se restano dati di esempio, pagine legali mancanti o, nei testi che pubblica, un segnaposto `[DA COMPLETARE …]` o `[DA VERIFICARE …]` dei [template legali](legal-templates/README.md#segnaposto). `yarn cf:check` simula il deploy di ogni ambiente **senza account**: verifica configurazione, tipi e peso del Worker. Non può verificare che bucket, segreti e dominio esistano davvero.

## 8. Primo deploy

**Prima**, se il progetto ne ha: i [passi del progetto](#passi-del-progetto) che vanno fatti prima di pubblicare, per esempio le migrazioni di un database. Nella base non ce ne sono.

```sh
yarn deploy
```

Esegue `yarn build` e `wrangler deploy --env production`. Prima controlla che nella shell, o nei file `.env`, non ci sia una variabile che cambia il build o la destinazione, e se c'è si ferma senza costruire e dice come toglierla (`unset …`):

- `ALLOW_EXAMPLE_DATA`, usata per provare il template, fa saltare i controlli: andrebbero online dati di esempio o un sito senza pagine legali;
- `BUILD_VARIANT`, `SITE_DIR`, `MEDIA_LOCAL`, `TEST`, `VITEST`, `NODE_ENV=test` e `DEBUG` servono ai test o alla diagnosi;
- `NUXT_…`, `NITRO_…`, `SERVER_PRESET` e `WRANGLER_BUILD_…` sostituiscono parti della configurazione, per esempio il dominio del sito. La configurazione sta in `site/` e in `wrangler.jsonc`;
- `VERCEL_ENV=preview`, oppure `CONTEXT=deploy-preview` o `branch-deploy` insieme a `NETLIFY=true`, fanno credere al build di essere un'anteprima di quei servizi: `robots.txt` vieterebbe tutto il sito ai motori di ricerca;
- `WRANGLER_CI_OVERRIDE_NAME` pubblica su un Worker con un altro nome, e Wrangler dà solo un avviso. `CLOUDFLARE_API_BASE_URL` (o `CF_API_BASE_URL`), `WRANGLER_API_ENVIRONMENT`, `CLOUDFLARE_COMPLIANCE_REGION`, `CLOUDFLARE_API_HEADERS`, `WRANGLER_AUTH_DOMAIN`, `WRANGLER_AUTH_URL` e `WRANGLER_TOKEN_URL` cambiano il server o le credenziali con cui si pubblica. Fermano la pubblicazione anche se vuote. La prima la imposta da sé Workers Builds, che perciò [non si può usare](#vie-di-pubblicazione-non-supportate).

I file controllati sono quelli che leggono il build e Wrangler: `.env`, `.env.local` e, per l'ambiente su cui pubblichi, `.env.production` e `.env.production.local` (o `.env.preview…`). In più `.env.yarn`, se esiste: Yarn ne passa le variabili a ogni comando che avvia, al posto di quelle della shell, quindi per una variabile scritta lì `unset` non basta. In tutti questi file le variabili dei primi tre punti e dell'ultimo fermano la pubblicazione comunque siano scritte, anche con il valore vuoto: cancella la riga.

Restano ammesse le variabili che scelgono l'account: `CLOUDFLARE_ACCOUNT_ID`, che vince su un eventuale `account_id` in `wrangler.jsonc`, `CLOUDFLARE_AUTH_PROFILE` e le credenziali. Con l'account sbagliato non va online nulla: lì il Worker non esiste e non ha i segreti elencati in `secrets.required`, quindi Wrangler si ferma prima di crearlo. `CLOUDFLARE_ENV` non ha effetto, perché `yarn deploy` indica sempre l'ambiente.

**Si pubblica solo ciò che è in un commit.** Altrimenti andrebbe online un sito che nessuno può rifare, e tornando a quel commit se ne avrebbe un altro. `yarn deploy` si ferma, prima di costruire, se la cartella non è un repository git o se trova:

- modifiche non ancora in un commit, anche in file che non riguardano il sito, o file che git non conosce;
- file di cui git non guarda più le modifiche (`git update-index --assume-unchanged` o `--skip-worktree`);
- file ignorati da git che il build legge: qualunque file dentro `app/`, `i18n/`, `layers/`, `modules/`, `public/`, `server/`, `shared/`, `site/` e `scripts/lib/`, e nella cartella principale le configurazioni che Nuxt, Nitro, Vite, PostCSS e Wrangler cercano da soli (`.nuxtignore`, `.nitrorc`, `nitro.config.…`, `.config/`, `wrangler.json`…). I `.DS_Store` che macOS scrive aprendo una cartella non contano, tranne dentro `public/`: da lì andrebbero online come ogni altro file, con i nomi di ciò che la cartella contiene;
- collegamenti (symlink) che sono in un commit, in qualunque punto del progetto (anche al posto di `wrangler.jsonc` o di `package.json`), ma portano a file che non lo sono: fuori dal progetto, o ignorati da git. Git registra solo dove porta un collegamento, e il build legge ciò che trova lì. Non guarda i collegamenti che incontra seguendone uno;
- impostazioni in un `.nuxtrc`, che Nuxt somma a `nuxt.config.ts`: quello del progetto, quello di una cartella che lo contiene (da un worktree, Nuxt legge quello del repository) e quello personale, in `~/.nuxtrc` o `~/.config/.nuxtrc`. Le righe `setups.…` le scrive Nuxt da sé durante `yarn test` e non danno fastidio; nemmeno le preferenze `telemetry`, `updateCheck` e `tools`.

Il messaggio elenca i file e dice come rimediare. Di un submodule guarda le modifiche e i file nuovi, non quelli ignorati. Non controlla `node_modules/`: se hai modificato a mano una dipendenza, prima cancella quella cartella ed esegui `yarn install --immutable`.

**Le credenziali non arrivano al build.** Durante `yarn build` gira il codice di ogni dipendenza, che potrebbe leggere il token con cui si pubblica. `yarn deploy` toglie quindi dal suo ambiente tutte le variabili `CLOUDFLARE_…`, `CF_…`, `WRANGLER_…` e `R2_…`: le riceve solo Wrangler. Se sono scritte in `.env`, `nuxt build` le trova vuote. In `.env.yarn` invece fermano la pubblicazione, perché Yarn le passerebbe comunque al build: tienile nella shell o in `.env.local`. Se a Yarn è stato detto di leggere altri file (`injectEnvironmentFiles` in un `.yarnrc.yml`, o la variabile `YARN_INJECT_ENVIRONMENT_FILES`), durante `yarn deploy` il build ne riceve comunque solo `.env.yarn`. È una difesa contro chi cerca le credenziali fra le variabili, non un isolamento: il build può leggere i file della cartella e quelli della tua utenza, compreso l'accesso salvato da `wrangler login`.

Poi cancella `.output/`, così può andare online solo ciò che ha appena costruito. Per questo si pubblica **sempre con `yarn deploy`**, mai chiamando Wrangler a mano dopo un build fatto in altro modo. Durante `yarn deploy` il build stampa lo stesso `You can deploy this build using …` di sempre: ignora quel suggerimento, il comando giusto lo esegue lo script subito dopo.

Il divieto riguarda il Worker del sito. Un progetto può tenere in `scripts/` un altro Worker, per esempio uno strumento di prova, e pubblicarlo con `wrangler deploy --config scripts/<strumento>/wrangler.jsonc`: i test lo accettano se la configurazione ha un altro `name` e non pubblica nulla di `.output/`, e se il comando non aggiunge altro che cambi cosa o dove si pubblica: un file, `--assets`, `--name`, `--cwd`, la variabile `WRANGLER_CI_OVERRIDE_NAME`.

In un solo passaggio Cloudflare:

- carica il Worker e i file statici;
- crea gli archivi dei Durable Object elencati in `exports` (nella base `Limiter`, quello dei contatori): non c'è nulla da creare a mano;
- collega tutto ciò che il blocco `production` elenca: limiti delle raffiche (`ratelimits`), bucket e le altre risorse del progetto;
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

La prova consuma i limiti veri: tre invii accettati sono il massimo della giornata per quell'indirizzo email (`contactPerSender`) e tre dei dieci della rete da cui scrivi (`contactPerIp`). Per ripeterla nello stesso giorno aspetta dieci minuti e usa **un altro indirizzo**; con lo stesso il form rifiuta già il primo invio, ed è il comportamento voluto.

Se il form risponde "servizio non disponibile" (`503`), il motivo è nei log:

| Nel log                                   | Causa                                                                                                                                             | Rimedio                                                                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `quota_store_error`                       | L'archivio dei contatori non risponde. Al primo deploy il sospetto è la **giurisdizione UE** dei Durable Object, che in locale non si può provare | In `site/limits.ts`, blocco `quotaStore`: `jurisdiction: null` e `locationHint: 'weur'`, un commit, poi `yarn deploy`. I contatori stanno di norma in Europa occidentale ma **senza garanzia**: aggiorna l'informativa privacy |
| `config_error`                            | Manca o non è valida la variabile indicata in `detail`. Con molte variabili insieme le righe sono più d'una                                       | [SEGRETI.md](SEGRETI.md)                                                                                                                                                                                                       |
| `email_error` con `http_401` o `http_403` | Chiave di Brevo sbagliata, permessi insufficienti o blocco degli IP sconosciuti                                                                   | [Configurare Brevo](FORM-CONTATTO.md#configurare-brevo)                                                                                                                                                                        |
| `email_error` con `http_400`              | Di solito il mittente non è verificato                                                                                                            | Dominio e mittente in Brevo devono coincidere con `email.sender` in `site/site.ts`                                                                                                                                             |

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
2. **Regola contro i bot che cercano falle** (`.php`, `/wp-`, `.env`…), perché non consumino la quota del Worker: [ANTI-ABUSO.md](ANTI-ABUSO.md#regola-waf-contro-i-bot-che-cercano-falle).
3. **Regola di rate limiting**: [ANTI-ABUSO.md](ANTI-ABUSO.md#regola-waf).
4. Verifica le intestazioni su [securityheaders.com](https://securityheaders.com) e che la console del browser non riporti errori.

## Deploy successivi

Se ci sono immagini nuove, prima quelle:

```sh
yarn media:sync --remote
```

Poi i [passi del progetto](#passi-del-progetto) che si ripetono a ogni deploy, se ce ne sono (per esempio le migrazioni nuove). Infine il sito:

```sh
yarn deploy
```

## Ambiente di anteprima (facoltativo)

È un secondo Worker, con risorse proprie: bucket, segreti, contatori e tutto ciò che il blocco `preview` di `wrangler.jsonc` elenca. Serve a mostrare modifiche prima di pubblicarle; le pagine dicono ai motori di ricerca di non indicizzarle.

1. Crea i bucket e le altre risorse del blocco `preview` (passo 4: di norma il nome finisce con `-preview`) e inserisci tutti i [segreti](#6-segreti-di-produzione) con `--env preview`, con valori nuovi.
2. `yarn deploy --env preview`. Vale lo stesso controllo della produzione: anche l'anteprima è su Internet, invia email vere e raccoglie i dati di chi scrive, quindi servono dati aziendali e pagine legali veri. Un sito ancora con i dati di esempio si mostra in locale: `ALLOW_EXAMPLE_DATA=true yarn build`, poi `yarn preview`.
3. L'indirizzo è `https://<nome>-preview.<account>.workers.dev`. **Il form funziona solo con un dominio proprio**: indicalo in `previewDomain` (`site/site.ts`) e nelle `routes` del blocco `preview`, perché le richieste da `workers.dev` vengono rifiutate.

Le immagini arrivano comunque da `mediaDomain`, cioè dal bucket delle immagini di produzione. Le email partono davvero: usa un destinatario di prova.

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
         # Un passo solo: `yarn deploy` si rifiuta se trova ALLOW_EXAMPLE_DATA o altre variabili che cambiano il
         # build, o file che non sono in un commit. Nessun passo prima deve quindi crearne o modificarne
         - run: yarn deploy
           env:
             CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
             CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
   ```

   Mai `pull_request_target`, e mai questi segreti nel workflow delle pull request.

Le immagini si pubblicano comunque dal computer: le credenziali R2 non vanno in CI.

## Vie di pubblicazione non supportate

Si pubblica in due modi: **dal terminale** con `yarn deploy`, oppure da [GitHub Actions](#deploy-da-github-actions-facoltativo), che esegue lo stesso comando. Le altre vie no:

- **Workers Builds** (dashboard → il Worker → Settings → Builds), il servizio di Cloudflare che costruisce e pubblica a ogni push. Imposta da sé `WRANGLER_CI_OVERRIDE_NAME`, una delle variabili che `yarn deploy` rifiuta: con quella variabile il nome del Worker non è più quello di `wrangler.jsonc`, e da qui non si può distinguere il valore giusto da uno sbagliato. Il deploy si ferma quindi sempre, senza pubblicare nulla. Non aggirarlo lasciando il comando proposto da Cloudflare, che chiama Wrangler direttamente: salterebbe tutti i controlli del [passo 8](#8-primo-deploy), e senza `--env` non userebbe la configurazione di produzione. Per pubblicare da un push usa GitHub Actions.
- **Wrangler chiamato a mano** per pubblicare il Worker del sito, per gli stessi motivi.
- **L'editor nella dashboard** di Cloudflare: la modifica sparisce al deploy successivo.

## Limiti del piano gratuito

Valori letti sulla documentazione Cloudflare a dicembre 2026. Quelli giornalieri si azzerano a mezzanotte UTC e sono condivisi da tutti i progetti dell'account. La tabella riguarda i servizi usati dalla base: se il progetto ne aggiunge altri, i loro limiti vanno in [Passi del progetto](#passi-del-progetto).

| Risorsa                     | Limite gratuito                                                         | Se si supera                                                           |
| --------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| File statici                | Nessun limite di richieste; 20.000 file per versione                    | —                                                                      |
| Worker                      | 100.000 richieste al giorno, 10 ms di CPU per richiesta, 3 MB compressi | Errore 1027 sulle pagine dinamiche e sul form; quelle statiche restano |
| Durable Object              | 100.000 richieste al giorno, 100.000 righe scritte, solo SQLite, 5 GB   | Il form risponde `503`                                                 |
| R2                          | 10 GB, 1 milione di scritture e 10 milioni di letture al mese           | **Si paga** l'eccedenza                                                |
| Image Transformations       | 5.000 trasformazioni uniche al mese (spente nella base)                 | Le nuove dimensioni non vengono generate                               |
| Log dei Worker              | 7 giorni al massimo, 500 MB al giorno                                   | I log in più si perdono                                                |
| Regole WAF di rate limiting | 1                                                                       | —                                                                      |
| Regole WAF personalizzate   | 5 per dominio, senza espressioni regolari                               | —                                                                      |

- **Rate Limiting binding**: la documentazione non dichiara né un costo né la disponibilità sul piano gratuito. Se il deploy lo rifiutasse, segnalalo prima di toglierlo: è il primo filtro contro le raffiche.
- **Consumo del form di contatto**: ogni apertura del form usa 1 richiesta al Worker e 2 al Durable Object; ogni invio 1 richiesta e di norma 4 al Durable Object, 6 con la risposta automatica (dettagli in [ANTI-ABUSO.md](ANTI-ABUSO.md#quanto-costa-un-invio)).
- Per R2 imposta un avviso di consumo: dashboard → Notifications → Add → Usage Based Billing.

## Privacy

Cloudflare è un fornitore statunitense che tratta dati per conto del titolare (indirizzi IP, contenuto delle richieste, file). Va quindi:

- **nominato nell'informativa privacy** e nell'elenco dei responsabili esterni (i template lo contengono già);
- accettato come responsabile del trattamento tramite il suo [Data Processing Addendum](https://www.cloudflare.com/cloudflare-customer-dpa/), di cui conservare una copia.

Per il trasferimento negli USA Cloudflare dichiara l'adesione al **Data Privacy Framework** e, in subordine, le clausole contrattuali standard. `[DA VERIFICARE]` La validità del Data Privacy Framework è oggetto di un ricorso davanti alla Corte di giustizia UE (causa **C-703/25 P**), ancora pendente a dicembre 2026: controlla lo stato della causa e l'[elenco degli aderenti](https://www.dataprivacyframework.org/list) prima di andare online.

Della base restano nella UE, per configurazione, le immagini (bucket R2) e i contatori anti-abuso (Durable Object). Per ogni altro archivio del progetto la zona va scelta quando lo crei, e scritta nell'informativa. Le richieste passano invece dal data center Cloudflare più vicino a chi visita.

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

| #   | Comando                                                         | Risultato atteso                                                       |
| --- | --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1   | `prova $SITO/it`                                                | `200`, con `etag`                                                      |
| 2   | `prova $SITO/`                                                  | `200`, con `etag`                                                      |
| 3   | `prova $SITO/it/`                                               | `307`, `location: /it`                                                 |
| 4   | `prova $SITO/favicon.ico`                                       | `200`, con `etag`                                                      |
| 5   | `prova $SITO/sitemap.xml`                                       | `307`, `location: /sitemap_index.xml`                                  |
| 6   | `prova -H 'Sec-Fetch-Mode: navigate' $SITO/it/prova-404`        | `404`, con `etag`: il file, senza Worker                               |
| 7   | `prova $SITO/it/prova-404`                                      | `404`, `cache-control: no-store`, **senza** `etag`: risponde il Worker |
| 8   | `prova -H 'Sec-Fetch-Mode: navigate' $SITO/api/contact`         | `404`, con `etag`                                                      |
| 9   | `prova -X POST -H 'Sec-Fetch-Mode: navigate' $SITO/api/contact` | `405`                                                                  |
| 10  | `prova $SITO/_nuxt/prova-404.js`                                | `404`, `cache-control: no-store`: risponde il Worker                   |
| 11  | `prova $SITO/IT`                                                | `404`, `cache-control: no-store`, **senza** `etag`                     |
| 12  | `prova -H 'Sec-Fetch-Mode: navigate' $SITO/IT`                  | `404`, con `etag`                                                      |

Le lingue del 404 e le intestazioni di sicurezza:

```sh
curl -s -H 'Sec-Fetch-Mode: navigate' $SITO/en/prova-404 | grep -o '<title>[^<]*'
curl -s -H 'Sec-Fetch-Mode: navigate' $SITO/prova-404 | grep -o '<title>[^<]*'
for p in /it /it/ /it/prova-404 /favicon.ico /sitemap.xml; do
  echo "$p $(curl -s -o /dev/null -D - -H 'Sec-Fetch-Mode: navigate' $SITO$p | grep -icE '^(content-security-policy|strict-transport-security|x-content-type-options):')"
done
```

Il primo comando risponde `Page not found`, il secondo il titolo in tutte le lingue. Il ciclo scrive `3` accanto a ogni indirizzo.

Un indirizzo con due barre o una barra rovesciata non deve portare a un altro sito. In locale Wrangler risponde `307` con `location: /example.org/`; su Cloudflare può cambiare lo stato, ma una `location` non deve mai iniziare con `//`, con `/\` o con `https://example.org`:

```sh
prova --path-as-is -H 'Sec-Fetch-Mode: navigate' "$SITO//example.org/"
prova --path-as-is -H 'Sec-Fetch-Mode: navigate' "$SITO/\\example.org/"
```

Se il sito ha un redirect con una parte variabile (`/blog/* /it/notizie/:splat`), prova anche quello: la `location` deve iniziare con `/it/notizie/`.

```sh
prova --path-as-is "$SITO/blog//example.org"
```

Se un risultato è diverso:

- **una `location` che porta a `example.org`**: chiunque può preparare un link con il dominio del sito che apre un altro sito. Segnalalo subito e, finché non è risolto, togli i redirect con una parte variabile.
- **6 senza `etag`**: Cloudflare non sta usando il 404 statico. Il sito funziona lo stesso, ma ogni pagina inesistente conta nella quota.
- **7 con `etag`**: le richieste dei bot non arrivano al Worker. Per la quota è meglio.
- **11 con `200`**: gli indirizzi con le maiuscole creano una seconda copia delle pagine, a carico del Worker. Segnalalo.
- **10 con `immutable`**: il `404` di un file mancante resterebbe un anno nella cache dei browser. Segnalalo: [perché è un problema](PAGINE-STATICHE.md#lalternativa-run_worker_first).
- **1 o 2 senza `etag`**: controlla che nella dashboard non sia attiva una funzione che riscrive le pagine ([passo 10](#10-impostazioni-del-dominio)).

In ogni caso annota il risultato e correggi [PAGINE-STATICHE.md](PAGINE-STATICHE.md).
