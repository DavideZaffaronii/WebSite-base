# Segreti

Un segreto è un valore che dà accesso a qualcosa: chiavi API, token, password, chiavi di firma.

## Regole

1. **Mai** in un file committato, in `wrangler.jsonc`, nei log, nei messaggi d'errore, in uno screenshot o **in chat con un agente AI**.
2. In locale stanno in `.dev.vars` (letto dal Worker) e `.env` (letto dagli script). Git ignora entrambi: nella repo ci sono solo `.dev.vars.example` e `.env.example`, senza valori.
3. In produzione si inseriscono con `wrangler secret put`, **sempre con `--env`**. Senza, il segreto finirebbe sul Worker sbagliato.
4. Valori **diversi per ogni ambiente**.
5. Gli originali si conservano in un password manager, ad esempio [Bitwarden](https://bitwarden.com) (open source, gratuito). `ALTCHA_HMAC_KEY` e `LOG_HMAC_KEY` non serve conservarle: si rigenerano. Una chiave del progetto che cifra dati da rileggere invece va conservata: senza, quei dati sono persi.
6. Permessi minimi e, dove possibile, una scadenza.
7. In CI solo tramite **GitHub Actions Secrets**, con permessi minimi e scadenza. Mai stamparne il valore, nemmeno trasformato (es. in base64), e mai elencare le variabili d'ambiente in un passo del workflow (`env`, `printenv`).

**Per gli agenti AI:** non chiedere mai di incollare un segreto; non leggere, stampare o scrivere valori; quando ne serve uno, fermarsi e dare il comando con cui il titolare lo inserisce da solo; se se ne vede uno esposto, fermarsi e dirlo subito.

## Elenco

Quelli usati dalla base. Quelli che aggiunge il progetto sono in fondo, in [Segreti del progetto](#segreti-del-progetto).

| Segreto                                                                       | A cosa serve                                          | Dove si ottiene                                                          | In locale                                 | In produzione                         |
| ----------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------- | ------------------------------------- |
| `ALTCHA_HMAC_KEY`                                                             | Firma le verifiche anti-bot e i token del form        | Si genera                                                                | `.dev.vars`, creato da `yarn setup:dev`   | Secret del Worker                     |
| `LOG_HMAC_KEY`                                                                | Rende illeggibili IP ed email nei log e nei contatori | Si genera                                                                | `.dev.vars`, creato da `yarn setup:dev`   | Secret del Worker                     |
| `BREVO_API_KEY`                                                               | Invio delle email                                     | Brevo → [FORM-CONTATTO.md](FORM-CONTATTO.md#configurare-brevo)           | Non serve: le email vanno a Mailpit       | Secret del Worker                     |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` (più `R2_ACCOUNT_ID`, non segreto) | Pubblicare le immagini con `yarn media:sync --remote` | Cloudflare → [IMMAGINI.md](IMMAGINI.md#credenziali-per-pubblicare)       | `.env`, solo sul computer di chi pubblica | **Mai** sul Worker né in CI           |
| `CLOUDFLARE_API_TOKEN` (più `CLOUDFLARE_ACCOUNT_ID`, non segreto)             | Deploy da GitHub Actions, se lo attivi                | Cloudflare → [DEPLOY.md](DEPLOY.md#deploy-da-github-actions-facoltativo) | Non serve: `npx wrangler login`           | GitHub → Settings → Secrets → Actions |

Le credenziali R2 e il token di deploy sono due cose diverse: le prime vedono solo il bucket delle immagini, il secondo solo il Worker.

## Inserire i segreti in produzione

Serve aver eseguito `npx wrangler login` ([DEPLOY.md](DEPLOY.md)). Ne va inserito uno per ogni nome in `secrets.required`, blocco `production` di `wrangler.jsonc`. Qui sotto ci sono i comandi per quelli della base. Per quelli del progetto cambia il nome, ma **prima va scelto il modo**, che dipende da cosa succede se il segreto si perde.

### Un segreto che si può rigenerare

Le chiavi generate della base passano direttamente dal generatore a Cloudflare, senza mai comparire sullo schermo e senza che ne resti una copia. Va bene solo perché rifarle non costa nulla: chi stava compilando un form ricarica la pagina, e i log di un giorno non si collegano più a quelli del giorno prima.

```sh
openssl rand -base64 32 | npx wrangler secret put ALTCHA_HMAC_KEY --env production
openssl rand -base64 32 | npx wrangler secret put LOG_HMAC_KEY --env production
```

La chiave di Brevo va incollata quando il comando la chiede (al posto del valore compaiono degli asterischi):

```sh
npx wrangler secret put BREVO_API_KEY --env production
```

### Un segreto da cui dipendono dati già salvati

Una chiave che cifra o firma qualcosa che resta (dati cifrati in un database, sessioni o codici già emessi che devono continuare a valere) **non si crea con la pipe**: se un giorno il Worker venisse ricreato, o il segreto sovrascritto per errore, senza una copia quei dati sarebbero persi per tutti. La base non ne ha; un progetto dice quali sono nella sua tabella dei segreti e nei [passi del progetto](DEPLOY.md#passi-del-progetto).

1. Genera il valore **nel password manager**, con il suo generatore (almeno 32 caratteri casuali), e salvalo lì con il nome del segreto e dell'ambiente. Così non passa dal terminale.
2. Copialo dal password manager ed esegui il comando **senza valore**: Wrangler lo chiede, e ciò che incolli non compare sullo schermo.

   ```sh
   npx wrangler secret put <NOME_DEL_SEGRETO> --env production
   ```

3. Svuota gli appunti. Mai il valore dentro un comando (resterebbe nella cronologia della shell), in un file della repo o in chat con un agente AI.

Per cambiarlo non basta inserirne uno nuovo: ciò che è stato cifrato con il vecchio non si leggerebbe più. Si segue la procedura che il progetto scrive nella colonna "come si ruota".

### Dalla dashboard

In alternativa si possono inserire dalla dashboard: Workers & Pages → il Worker → Settings → Variables and Secrets → Add, tipo **Secret**. Attenzione a scegliere il Worker dell'ambiente giusto (`…-preview` è un altro Worker).

### Controllare

Per vedere **quali** segreti ci sono, mai i valori: `npx wrangler secret list --env production`. Per l'ambiente di anteprima si ripete tutto con `--env preview`, con valori nuovi.

Se un segreto manca, il deploy si ferma e dice quale. Se manca a runtime, il sito resta visibile, gli endpoint rispondono `503` e nei log compare solo il **nome** della variabile.

## Ruotare un segreto

Ogni `secret put` sostituisce il valore precedente ed è attivo in pochi secondi, senza un nuovo deploy.

| Segreto                | Come si ruota                                                                                  | Effetti                                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `ALTCHA_HMAC_KEY`      | Ripeti il comando                                                                              | Chi sta compilando il form in quel momento deve reinviare                                                  |
| `LOG_HMAC_KEY`         | Ripeti il comando                                                                              | I contatori ripartono da zero, compreso il tetto giornaliero di email. Meglio non farlo durante un attacco |
| `BREVO_API_KEY`        | Crea una nuova chiave in Brevo, inseriscila, fai un invio di prova, **poi** elimina la vecchia | Nessuno, se segui l'ordine                                                                                 |
| Credenziali R2         | Crea un nuovo token, aggiorna `.env`, elimina il vecchio                                       | Nessuno per il sito                                                                                        |
| `CLOUDFLARE_API_TOKEN` | Crea un nuovo token, aggiorna il secret su GitHub, elimina il vecchio                          | Nessuno per il sito                                                                                        |

Quando: alla scadenza, quando una persona che lo conosceva lascia il progetto, e subito se è stato esposto. Altrimenti una volta l'anno.

## Se un segreto è stato esposto

Consideralo compromesso anche se il file è stato cancellato: la storia di git, le cache e le chat lo conservano. In quest'ordine:

1. **Revoca** subito quello vecchio, dalla dashboard del servizio (per le chiavi generate basta sostituirle).
2. **Rigenera** e inserisci quello nuovo con i comandi sopra.
3. **Controlla cosa è stato fatto** con quella chiave: Brevo → Transactional → Logs per invii che non riconosci; Cloudflare → Manage Account → Audit Log per modifiche; R2 per oggetti sconosciuti.
4. **Ripulisci** il punto in cui è comparso. Riscrivere la storia di git serve solo dopo la revoca, e non la sostituisce.
5. **Valuta un data breach.** Se qualcuno può aver visto dati personali (per esempio messaggi o indirizzi nei log di Brevo), il titolare ha **72 ore** da quando ne viene a conoscenza per notificare il Garante, salvo rischio improbabile per le persone (art. 33 GDPR). Coinvolgi subito il titolare e un consulente privacy.
6. Annota data, causa e rimedio.

## Protezioni automatiche

- **gitleaks** controlla ogni commit (hook) e tutta la storia in CI, con regole aggiuntive per le chiavi di Brevo e i file `.pem`/`.p8`. L'hook non va mai aggirato con `--no-verify`.
- **`.claude/settings.json`** vieta agli agenti AI di leggere i file dei segreti, anche con comandi da terminale: ogni `.env*` e ogni `.dev.vars*`, qualunque sia il suffisso, tranne i due `.example`. L'eccezione è una regola che inizia con `!` e sta **dopo** quella che corregge: tieni quest'ordine se ne aggiungi, e non usare `[…]`, che lì ha un altro significato. È una rete in più e non copre ogni modo possibile di leggere un file: non sostituisce le regole.
- **`yarn lint`** rifiuta in `wrangler.jsonc` le variabili con un nome da segreto. Se una è davvero pubblica (es. l'identificativo di una chiave) si dichiara in `publicVars` di `site/env.ts`.
- **Un test** cerca nel codice inviato al browser i nomi e i valori dei segreti.
- I segreti si leggono solo da `useRuntimeEnv(event)` (`server/utils/env.ts`), che li controlla con Zod. Non passano da `runtimeConfig`, quindi non possono finire per errore nella parte pubblica.

## Aggiungere un segreto

1. `site/env.ts`: nome e schema Zod.
2. `.dev.vars.example`: nome, senza valore, con un commento su dove si ottiene. Con `# @generate` sulla riga sopra, `yarn setup:dev` lo crea casuale.
3. `wrangler.jsonc`: `secrets.required`, poi `yarn cf:types`. Se è obbligatorio va in **ogni** ambiente, compreso quello locale: senza, Wrangler ignora il valore in `.dev.vars` e gli endpoint rispondono `503`.
4. `test/fixtures/project-env.ts`: un valore **finto** per i test unitari, es. `'valore-finto-'.repeat(3)`.
5. `.dev.vars`, se esiste già: `yarn setup:dev` non lo modifica. Aggiungi la riga a mano, oppure elimina il file e ripeti il comando, che genera di nuovo tutti i segreti segnati con `# @generate`.
6. Solo per un segreto che non si genera (es. la chiave di un servizio esterno): un valore finto anche in `vars` di `test/e2e/project-setup.ts`, per tutti i Worker, così i test e2e funzionano anche in CI.
7. La tabella in [Segreti del progetto](#segreti-del-progetto), più in basso: a cosa serve, dove si ottiene, come si ruota.

Se salti un passo per un segreto obbligatorio:

| Manca il passo | Chi lo segnala                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 2              | `yarn test`                                                                                                              |
| 3              | `yarn lint` per `secrets.required`, `yarn cf:check` per i tipi                                                           |
| 4              | `yarn test`: i file di test che costruiscono un ambiente si fermano all'avvio, senza attese, con il nome della variabile |
| 5 o 6          | `yarn test:e2e`, prima del build, con il nome della variabile                                                            |

## Segreti del progetto

Nella base non ce ne sono. Le repo derivate aggiungono qui le proprie righe, con le stesse colonne dell'elenco e la procedura di rotazione.
