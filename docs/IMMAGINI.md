# Immagini

Le immagini del sito stanno su **Cloudflare R2**, mai nel repository. Uno script le prepara sul tuo computer (varianti, formati leggeri, metadati rimossi) e le carica; il sito usa le varianti già pronte, senza trasformazioni a runtime e senza costi.

Uniche eccezioni nel repository: favicon e icone del manifest in `public/`, e `test/fixtures/media/esempio.jpg`, una piccola foto con una posizione GPS finta, che serve ai test per provare che venga rimossa.

## Aggiungere un'immagine

1. Metti l'originale in `media/` (cartella ignorata da git: conservane una copia altrove). Vanno bene JPEG, PNG, WebP, AVIF e TIFF, fino a 40 MB e 100 megapixel. Le sottocartelle entrano nel nome: `media/home/Foto Ufficio.jpg` diventa `home-foto-ufficio`.
2. Prepara e carica nel bucket **locale**:

   ```sh
   yarn media:sync
   ```

3. Apri `site/media.json` e scrivi il testo alternativo nelle due lingue:

   ```json
   "alt": { "it": "Il laboratorio visto dall'ingresso", "en": "The workshop seen from the entrance" }
   ```

   `alt` dice cosa mostra l'immagine a chi non la vede, senza "immagine di…". Se è solo decorativa: `"decorative": true`. Finché manca, `yarn dev` e `yarn build` lo segnalano.

4. Usala:

   ```vue
   <MediaImage name="home-foto-ufficio" sizes="(min-width: 768px) 50vw, 100vw" class="rounded-lg" />
   ```

5. Committa `site/media.json`. Prima del deploy, pubblica: `yarn media:sync --remote`.

Per **sostituire** un'immagine, metti il nuovo file con lo stesso nome e ripeti dal punto 2: cambia l'hash nell'indirizzo, quindi nessuno vede la vecchia versione dalla cache. Controlla che l'`alt` sia ancora giusto.

Per **toglierla**, elimina il file da `media/` e la voce da `site/media.json`, fai un commit, pubblica il sito, poi `yarn media:sync --remote --prune`.

## `MediaImage` è l'unico modo previsto

`app/components/MediaImage.vue` è logica senza stile: aggiunge da solo `alt`, `width` e `height` (la pagina non si sposta durante il caricamento), AVIF con WebP di riserva, tutte le larghezze. `class` e gli altri attributi vanno sul tag `<img>`.

- **`sizes`**: quanto spazio occupa l'immagine nella pagina. Se manca, il browser immagina tutta la larghezza e scarica una versione troppo grande.
- **`priority`**: solo per l'immagine principale visibile all'apertura, **una per pagina**. Le altre si caricano quando servono.

Non usare `<NuxtPicture>`: scrive nell'HTML un attributo `onerror`, cioè JavaScript inline, che la CSP blocca segnalando una violazione su ogni immagine. `<NuxtImg>` funziona ma obbliga a ripetere a mano `alt`, dimensioni e formati, quindi non si usa nemmeno quello.

Per casi particolari (es. uno sfondo CSS) `useMedia('nome')` restituisce indirizzi, dimensioni, colore dominante e `alt`.

## Regole

- `alt` in italiano e inglese, oppure `decorative: true`.
- Dimensioni sempre presenti: con `MediaImage` è automatico.
- Nessuna immagine con metadati: lo script li toglie sempre (posizione GPS, data, modello del telefono). Non caricare file a mano nel bucket.
- Foto con persone riconoscibili: serve una liberatoria; per i minori, dei genitori.
- Immagini di cui hai i diritti. Conserva licenza e fonte.
- Il bucket delle immagini è **pubblico**: niente documenti o file riservati. Quelli vanno in un altro bucket, senza dominio pubblico.

## Come funziona lo script

Per ogni file: controlla formato e dimensioni; applica la rotazione della fotocamera; genera larghezze 320, 640, 960, 1280 e 1920 (mai oltre l'originale, la cui larghezza si aggiunge se è sotto 1920) in AVIF e WebP, senza metadati; calcola un hash dal file sorgente e dai parametri, uguale su macOS e Linux; carica solo ciò che manca; aggiorna `site/media.json` senza toccare gli `alt` già scritti.

| Opzione               | Effetto                                                                                                                             |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| _(nessuna)_           | Bucket locale                                                                                                                       |
| `--remote`            | Bucket di produzione. Con `--env preview`, quello di anteprima (che nessuna pagina legge). `--env` senza `--remote` viene rifiutata |
| `--dry-run`           | Mostra cosa farebbe, senza scrivere nulla                                                                                           |
| `--prune`             | Elimina dal bucket le immagini non più nel manifest, dopo conferma (`--yes` negli script)                                           |
| `--seed`              | Riempie il bucket locale senza cambiare il manifest: lo usano `yarn setup:dev` e i test                                             |
| `--source <cartella>` | Legge gli originali da un'altra cartella                                                                                            |

`--prune` tocca solo oggetti con la forma dei nomi creati dallo script. Eseguilo **dopo** il deploy e con `site/media.json` aggiornato (`git pull`): con un manifest vecchio eliminerebbe immagini ancora usate dal sito online.

Finché `mediaDomain` è vuoto, in locale le immagini le serve il Worker da `/_media/…`. In produzione quella strada non esiste.

Quando `mediaDomain` è impostato, anche `yarn dev` e `yarn preview` mostrano le immagini **pubblicate**: così chi lavora al progetto le vede senza avere gli originali. Per vedere quelle appena preparate e non ancora pubblicate:

```sh
MEDIA_LOCAL=true yarn dev
```

Oppure con il Worker vero, con un build che serve solo a provare e non va pubblicato:

```sh
MEDIA_LOCAL=true ALLOW_EXAMPLE_DATA=true yarn build && yarn preview
```

## Preparare la produzione

> Il caricamento su un bucket vero non è stato provato: il template è testato contro un finto servizio S3 locale. Al primo utilizzo parti con `--dry-run` e controlla il risultato.

### Bucket e dominio

1. Crea il bucket con giurisdizione UE: [DEPLOY.md, passo 4](DEPLOY.md#4-bucket-delle-immagini).
2. Dashboard → **R2 object storage** → il bucket → **Settings** → **Custom Domains** → **Add**. Scrivi il sottodominio, es. `media.azienda.it`, e conferma con **Connect Domain**. Il dominio deve essere nello stesso account. In pochi minuti lo stato diventa **Active**.
3. Nella stessa pagina lascia **disattivata** la voce **Public Development URL** (`r2.dev`): ha limiti di velocità ed è solo per prove.
4. `site/site.ts`: `mediaDomain: 'media.azienda.it'`. La CSP si aggiorna da sola.
5. Aggiungi l'intestazione `nosniff`, che R2 non manda: dashboard → il dominio → **Rules** → **Overview** → **Create rule** → **Response Header Transform Rule**.
   - Nome: `nosniff media`
   - Custom filter expression: _Hostname_ _equals_ `media.azienda.it`
   - _Set static_ → `X-Content-Type-Options` → `nosniff` → **Deploy**
6. Dopo il primo caricamento, verifica: `curl -sI https://media.azienda.it/<chiave>` deve mostrare `x-content-type-options: nosniff` e `cache-control: public, max-age=31536000, immutable`.

### Credenziali per pubblicare

Valgono solo per il bucket delle immagini. Sono diverse dal token di deploy e stanno **solo sul computer di chi pubblica**.

1. Dashboard → **R2 object storage** → **Overview** → **Account Details** → accanto ad **API Tokens**, **Manage** → **Create Account API token**.
2. Permesso **Object Read & Write**; ambito: **solo** il bucket delle immagini; imposta una scadenza.
3. Cloudflare mostra una volta sola _Access Key ID_ e _Secret Access Key_. Lasciali aperti nel browser.
4. Nella cartella del progetto: `cp .env.example .env`, apri `.env` con il tuo editor e incolla i due valori e l'Account ID. Non passarli in chat e non darli a un agente AI.
5. Salva una copia nel password manager.

Questo tipo di token funziona solo con l'API compatibile S3, non con i comandi `wrangler r2 object` ([fonte](https://developers.cloudflare.com/r2/api/tokens/)): per questo lo script usa quella, all'indirizzo riservato ai bucket UE.

## Alternativa: trasformazioni di Cloudflare

Cloudflare può ridimensionare le immagini al volo (Image Transformations). È predisposto ma **disattivato**: le varianti già pronte non hanno limiti né dipendenze.

Può servire se le dimensioni necessarie non sono note in anticipo. Per attivarlo:

1. Dashboard → **Images** → **Transformations** → attivale per il dominio del sito.
2. Tra le origini consentite aggiungi `mediaDomain`.
3. `site/site.ts`: `imageTransformations: true`.

Il piano gratuito comprende 5.000 trasformazioni uniche al mese: ogni combinazione di immagine, larghezza e formato conta una volta. Oltre, le nuove combinazioni danno errore finché non inizia il mese dopo. In `yarn dev` si continuano a usare le varianti pronte; `yarn preview` usa il build di produzione, quindi chiede le trasformazioni, che in locale non esistono: provalo con `MEDIA_LOCAL=true` come sopra.
