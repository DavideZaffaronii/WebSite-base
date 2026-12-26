# Pagine statiche

In un sito vetrina ogni pagina è un file creato da `yarn build`. Cloudflare lo serve da solo: è gratis, senza limiti di richieste, e funziona anche se il Worker non risponde. Il Worker esiste solo per gli endpoint, come il form di contatto.

> **Verificato solo in locale.** Tutto ciò che questa pagina dice sulle risposte è provato da test eseguiti con Wrangler sul computer (`test/output/routing.test.ts`, `test/e2e/api/static-routing.spec.ts`). Su Cloudflare va confermato dopo il primo deploy, con i comandi in [DEPLOY.md](DEPLOY.md#verifica-delle-pagine-statiche).

## Cosa succede durante il build

- **Tutte le pagine di `app/pages/` diventano file**, in ogni lingua: sia quelle raggiunte da un link, sia quelle che nessuno collega. Non c'è un elenco da aggiornare.
- **Le pagine con un parametro** (`app/pages/blog/[slug].vue`) diventano file solo per gli indirizzi che il build conosce: quelli collegati da un'altra pagina e quelli scritti in `nitro.prerender.routes` (`nuxt.config.ts`). Senza nessun indirizzo il build si ferma, se il browser non potrebbe aprirle. Vedi [sotto](#pagine-con-un-parametro).
- **Un link interno che porta a una pagina inesistente ferma il build.** Vale per i link alle pagine, non per quelli a un file con un'estensione (`/listino.pdf`, `/vecchia.html`), che il build non segue. Unica eccezione: le pagine legali dichiarate in `site/site.ts` ma non ancora create, e solo con `ALLOW_EXAMPLE_DATA=true`. Senza quella variabile il build si ferma già prima, perché mancano.
- **Il build si ferma anche se una pagina resta senza file** e il browser non potrebbe aprirla ([sotto](#rendere-dinamica-una-pagina)).
- Vengono creati i 404 (`/404.html`, `/it/404.html`, `/en/404.html`), la sitemap e `_redirects`.
- **Un build fermato qui non lascia nulla da pubblicare.** Un link rotto, una pagina che non si riesce a creare e una pagina rimasta senza file fermano il build quando in `.output/` ci sono già le altre pagine; un [redirect](#redirect) rifiutato quando c'è già tutto. In ognuno di questi casi `.output/` viene cancellato, e il messaggio lo dice.

Se una pagina non riesce a diventare un file perché legge qualcosa che al build non c'è (la data di oggi, l'indirizzo di chi visita, un parametro dopo `?`), quella parte va calcolata nel browser, dentro `onMounted()`.

### Pagine con un parametro

Un blog o un catalogo con un file solo per tutte le voci, per esempio `app/pages/news/[slug].vue`:

```ts
// Con le parentesi quadre: `:slug` sarebbe preso alla lettera
definePageMeta({ i18n: { paths: { it: '/notizie/[slug]', en: '/news/[slug]' } } })

// L'indirizzo della stessa voce in ogni lingua: serve a hreflang e al cambio lingua
const setI18nParams = useSetI18nParams()
setI18nParams({ it: { slug: 'nuova-sede' }, en: { slug: 'new-office' } })
```

La sitemap elenca queste pagine senza le loro traduzioni, che il modulo non può conoscere. Non è un problema: i motori di ricerca le leggono dalla pagina.

## Chi risponde

Configurazione del template: `"not_found_handling": "404-page"` in `wrangler.jsonc`, senza `run_worker_first`.

| Richiesta                                                                      | Risposta                                                                                                        | Conta nella quota del Worker                                                      |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Una pagina, `/`, `robots.txt`, sitemap, favicon, un file di `/_nuxt/`          | Il file, `200`                                                                                                  | No                                                                                |
| `/it/`, `/it.html`                                                             | `307` verso `/it`                                                                                               | No                                                                                |
| `/sitemap.xml`                                                                 | `307` verso `/sitemap_index.xml`                                                                                | No                                                                                |
| Pagina inesistente **aperta dal browser**                                      | Il 404 statico, nella lingua dell'indirizzo                                                                     | No                                                                                |
| Pagina inesistente chiesta da un **bot** o da uno script (`/pagina-inventata`) | `404` creato dal Worker, con `no-store`                                                                         | **Sì**. I più battuti, come `/wp-login.php`, li ferma prima la regola WAF (sotto) |
| `/IT/contatti`, cioè una pagina con le **maiuscole** sbagliate                 | È un indirizzo inesistente: vale una delle due righe qui sopra. Dal browser il 404 è quello con tutte le lingue | Come sopra                                                                        |
| `/api/…` chiamato da una pagina con `$fetch`                                   | Il Worker                                                                                                       | **Sì**                                                                            |
| `/api/…` **aperto dal browser** (link, form HTML classico)                     | Il 404 statico; `405` se è un `POST`. **Mai il Worker**                                                         | No                                                                                |
| Un file di `/_nuxt/` che non c'è, chiesto da una pagina                        | `404` del Worker con `no-store`: non resta in cache                                                             | **Sì**                                                                            |

"Aperto dal browser" vuol dire con l'intestazione `Sec-Fetch-Mode: navigate`, che i browser aggiungono quando si apre un indirizzo o si segue un link. I bot di solito non la mandano: ogni loro richiesta a un indirizzo che non è un file **arriva al Worker**, che risponde `404`, e conta nella quota (100.000 richieste al giorno nel piano gratuito, per tutto l'account). L'intestazione non è una protezione e non serve a esserlo: chi scrive la richiesta decide se mandarla.

**Cosa ferma i bot, e cosa resta scoperto.**

- Gli indirizzi che provano di più (`/wp-login.php`, `/.env`, `/.git/config`) li ferma prima del Worker la [regola WAF contro i bot](ANTI-ABUSO.md#regola-waf-contro-i-bot-che-cercano-falle). Non è nel progetto: si crea a mano nella dashboard, una volta per dominio, dopo il primo deploy ([NUOVO-SITO.md, passo 11](NUOVO-SITO.md#11-protezione-dagli-abusi)). Finché manca, anche quelle richieste contano. In locale le regole WAF non esistono: qui e nei test `/wp-login.php` arriva al Worker.
- Resta scoperto ogni altro indirizzo inesistente chiesto senza quell'intestazione: `/pagina-inventata`, `/IT/contatti`, un file che manca in `/_nuxt/`. Ognuno costa una richiesta al Worker e un `404`. Un limite nel progetto non la risparmierebbe, perché conta anche una richiesta che il Worker rifiuta: chi vuole esaurire la quota di proposito può farlo ([cosa questi controlli non fermano](ANTI-ABUSO.md#cosa-questi-controlli-non-fermano)).
- A quota finita si fermano il form e gli altri endpoint, fino a mezzanotte UTC. Le pagine, che sono file, restano visibili.

Un caso raro: chi scrive a mano nella barra degli indirizzi un file di `/_nuxt/` che non esiste riceve il 404 statico con `immutable`, che resta nella cache del **suo** browser. Le pagine del sito non lo fanno mai.

### L'alternativa: `run_worker_first`

Si può indicare a Cloudflare quali indirizzi vanno al Worker, e solo quelli:

```jsonc
"not_found_handling": "404-page",
"run_worker_first": ["/api/*", "/_media/*"],
```

|                                             | Template: solo `404-page`                                  | Con `run_worker_first`                                      |
| ------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------- |
| Bot su indirizzi inesistenti                | Invocano il Worker, tranne quelli fermati dalla regola WAF | Ricevono il 404 statico, gratis                             |
| `/api/…` aperto dal browser                 | 404 statico                                                | Arriva al Worker                                            |
| File di `/_nuxt/` che non c'è               | `no-store`                                                 | 404 con `max-age=31536000, immutable`: **un anno in cache** |
| `/_media/…` (immagini in locale e nei test) | Arriva al Worker                                           | Solo se è nell'elenco: altrimenti in locale non si caricano |
| Pagina dinamica                             | Serve `"none"` (sotto)                                     | Va aggiunta all'elenco, una riga per lingua                 |

Il template non la usa per la terza riga. Quando si pubblica, i file di `/_nuxt/` cambiano nome: chi ha ancora aperta la versione precedente può chiederne uno che non c'è più. Se poi si torna indietro con `wrangler rollback` quel file esiste di nuovo, ma il suo browser continuerebbe a usare il 404 salvato e il sito gli resterebbe rotto. Inoltre un test della base (`test/e2e/api/headers.spec.ts`) pretende `no-store`, e con questa opzione fallisce.

## Rendere dinamica una pagina

Serve solo se il contenuto cambia a ogni visita e non si può caricare nel browser dopo l'apertura.

1. In `nuxt.config.ts`, un percorso per lingua:

   ```ts
   routeRules: {
     '/it/disponibilita': { prerender: false },
     '/en/availability': { prerender: false },
   },
   ```

2. In `wrangler.jsonc`: `"not_found_handling": "none"`.

**Il passo 2 è obbligatorio.** Con `404-page` Cloudflare risponde con il 404 statico a chi apre un indirizzo senza file, senza chiedere al Worker: la pagina funzionerebbe con uno script e non nel browser. Il build se ne accorge e si ferma, con l'elenco delle pagine.

Cosa cambia:

- ogni visita a quella pagina conta nella quota del Worker (100.000 richieste al giorno nel piano gratuito, per tutto l'account), e a quota finita la pagina non si apre;
- anche una pagina inesistente **aperta dal browser** la crea il Worker, quindi conta come quelle chieste da un bot;
- le altre pagine restano file, gratuite come prima;
- i test che descrivono il 404 statico (`test/output/routing.test.ts`, `test/e2e/static-site.spec.ts`, `test/e2e/api/static-routing.spec.ts`) vanno adattati alla scelta, perché verificano la configurazione del template.

## Aggiungere un endpoint

**Chiamato da una pagina** con `$fetch`: un file in `server/api/` e una voce in `site/limits.ts` ([ANTI-ABUSO.md](ANTI-ABUSO.md#proteggere-un-nuovo-endpoint)). Le pagine restano statiche. Ogni chiamata conta nella quota.

**Aperto dal browser**: il link di conferma in un'email, il ritorno da un pagamento o da un accesso esterno, un form HTML classico. Con la configurazione del template **riceve il 404 statico** e **nessun controllo del build se ne accorge**: il build conosce le pagine, non sa come verrà usato un endpoint. Due strade:

1. **Una pagina statica che chiama l'endpoint** (consigliata). Il link porta a `/it/conferma?codice=…`, una pagina normale che nel browser legge il codice e lo manda all'endpoint con `$fetch` in `POST`. Non cambia nessuna configurazione. In più, i programmi di posta che aprono i link in anticipo non confermano nulla al posto della persona, perché l'azione parte solo dalla pagina: meglio ancora dopo la pressione di un pulsante.
2. **`"not_found_handling": "none"`**, con gli effetti descritti sopra. È obbligata quando è un servizio esterno a decidere come si torna sul sito, per esempio con un `POST` da un'altra pagina.

In entrambi i casi aggiungi un test e2e che apra il link **con il browser** (`page.goto`): una richiesta fatta da uno script arriva al Worker e non vedrebbe il problema.

## Pagina 404

- **Con una lingua nell'indirizzo** (`/it/…`): il 404 di quella lingua, qualunque siano il browser e la lingua salvata.
- **Senza** (`/qualcosa`): i testi di tutte le lingue insieme. Il file è uno solo per tutti: sceglierne una in base al browser vorrebbe dire cambiare il testo sotto gli occhi di chi legge.

La grafica si fa in `app/error.vue`. I testi arrivano da `useErrorPage()`, che restituisce `versions`: una voce oppure una per lingua, da mostrare **tutte**. Non sostituirlo con `useI18n()`: la lingua seguirebbe il browser e Vue segnalerebbe un errore in console a ogni visita. Vale anche per ciò che si aggiunge alla pagina, per esempio un menu.

I file dei 404 rispondono anche al proprio indirizzo (`/404`, `/it/404`) con stato `200`, perché per Cloudflare sono file come gli altri. Contengono `noindex`, non sono nella sitemap e nessuna pagina li collega.

## Redirect

Per i vecchi indirizzi di un sito che si rifà, in `nuxt.config.ts`:

```ts
routeRules: {
  '/chi-siamo.html': { redirect: { to: '/it/chi-siamo', statusCode: 301 } },
},
```

Scrivi sempre lo stato: `301` dice ai motori di ricerca che lo spostamento è definitivo, mentre con la forma breve `redirect: '/it/chi-siamo'` è temporaneo (`307`).

Un'intera sezione si sposta con una riga sola: `'/blog/**': { redirect: { to: '/it/notizie/**', statusCode: 301 } }` porta `/blog/estate` a `/it/notizie/estate`, e `/blog` a `/it/notizie`.

Un redirect di `routeRules` vale con e senza la barra finale, come in `yarn dev`: `/chi-siamo` e `/chi-siamo/` portano alla stessa pagina, perché il build scrive una riga per ciascuno (non per gli indirizzi con un'estensione, come `/chi-siamo.html`). Dentro una sezione la barra finale resta nella destinazione: `/blog/estate/` porta a `/it/notizie/estate/`, e da lì Cloudflare a `/it/notizie/estate`, con un passaggio in più.

In `routeRules` l'unica parte variabile è `/**` alla fine, nell'indirizzo di partenza e nella destinazione: le altre forme (`*` in mezzo, `:nome` nella destinazione) Nuxt e Cloudflare le leggono in due modi diversi, e il build le rifiuta. Si scrivono in `public/_redirects`, con le regole di Cloudflare.

Oppure, per elenchi lunghi, un file `public/_redirects` con una riga per indirizzo (`/chi-siamo.html /it/chi-siamo 301`). Il build unisce le due fonti in `_redirects`, che Cloudflare esegue senza il Worker. A parità di indirizzo vale la riga di `public/_redirects`. Una riga di questo file vale solo per l'indirizzo scritto: se il vecchio sito usava la barra finale, scrivi `/chi-siamo/ /it/chi-siamo 301`, o tutte e due le forme.

Quando due sezioni si sovrappongono (`/blog/**` e `/blog/2020/**`), in `routeRules` vale la più precisa, in qualunque ordine siano scritte: il build le scrive in `_redirects` in quell'ordine, perché Cloudflare usa la prima riga che corrisponde. Le righe con `*` di `public/_redirects` restano invece nell'ordine in cui le scrivi, e vengono prima di quelle di `routeRules`: lì metti tu per prima la più precisa.

Il build controlla i redirect di tutte e due le fonti e si ferma se uno è scritto male (Cloudflare lo salterebbe con un solo avviso) o se lascia scegliere il sito di arrivo a chi prepara il link:

- la destinazione inizia con `/` seguita da una parte fissa (`/it/notizie/:splat`), oppure con `https://` e un dominio scritto per intero (`https://shop.example/:splat`);
- sono rifiutati `/:splat`, `/**`, `//altro.example`, `https://:splat`, `https://shop.example:splat` e le barre rovesciate: con `/vecchio/* /:splat` l'indirizzo `/vecchio//altro.example` porterebbe a `//altro.example`, cioè a un altro sito, con il dominio del cliente nel link;
- sono rifiutati anche `.` e `..` in qualsiasi punto di un indirizzo, pure scritti `%2e`: Cloudflare li risolve quando legge la riga, e `/it/../:splat` diventerebbe `/:splat`;
- l'indirizzo di partenza è un percorso, senza `?` e `#`: Cloudflare guarda solo quello, e la regola varrebbe con qualsiasi parametro;
- ogni parte variabile (`*`, `:nome`) compare una volta sola nell'indirizzo di partenza, e la destinazione usa solo quelle che lì sono definite (`:splat` per `*`): altrimenti Cloudflare scarta la regola senza avvisare, o lascia `:splat` scritto così nell'indirizzo di arrivo;
- la destinazione non finisce con `/index` o `/index.html`: si scrive l'indirizzo della pagina (`/it`);
- la destinazione non è un indirizzo che la stessa regola manda altrove (`/blog/* /blog/archivio/:splat`): Cloudflare esegue i redirect prima di cercare il file, e il browser girerebbe in tondo;
- in `public/_redirects` ogni indirizzo di partenza sta in una riga sola: Cloudflare userebbe la prima e salterebbe le altre;
- lo stato è `301`, `302`, `303`, `307` o `308`. In `public/_redirects` si può omettere (vale `302`) o scrivere `200`, che mostra un'altra pagina del sito senza cambiare indirizzo.

Cloudflare legge al massimo 2000 righe per un indirizzo solo e 100 con una parte variabile, ognuna di 2000 caratteri al massimo, e salta il resto: se `_redirects` ne ha di più il build si ferma. Un redirect di `routeRules` per un indirizzo solo occupa due righe, con e senza la barra finale.

Un redirect verso un altro sito con il dominio scritto per intero è accettato: lo decide chi scrive la regola, non chi visita. Il controllo è nel build, alla fine, quando `.output/` è già completo e contiene il redirect rifiutato: per questo il build, fermandosi, **cancella `.output/`**. Non resta nulla che si possa pubblicare a mano con Wrangler, saltando `yarn deploy`. Per pubblicare usa sempre `yarn deploy`, che rifà il build.

Il build controlla come è scritta la destinazione, **non che esista**: un errore di battitura (`/it/chi-siam`) porta al 404, e così una sezione spostata verso un indirizzo che non ha una pagina (`/blog` verso `/it/notizie`, se esistono solo le singole notizie). Prova i redirect con `yarn preview`, almeno un indirizzo per regola. In `yarn dev` funzionano solo quelli di `routeRules`: un indirizzo scritto in `public/_redirects` lì risponde 404, perché quel file lo legge Cloudflare (e Wrangler in `yarn preview`), non Nuxt.

**Vecchi indirizzi in PHP o di WordPress.** La [regola WAF contro i bot](ANTI-ABUSO.md#regola-waf-contro-i-bot-che-cercano-falle) arriva prima dei redirect e blocca, tra gli altri, gli indirizzi che finiscono in `.php`, `.asp`, `.aspx` o `.jsp`, quelli che iniziano con `/wp-` e quelli che contengono `/wp-content/`. Un redirect da `/contatti.php` o da `/wp-content/uploads/listino.pdf` non verrebbe mai eseguito: chi segue il vecchio link riceverebbe `403`. Se il sito ne ha, togli dalla regola la riga che li riguarda. In locale le regole WAF non esistono, quindi nessun test può accorgersene: dopo il deploy prova un vecchio indirizzo per tipo.

Per un indirizzo con un redirect di `routeRules` il build non crea nessun file, e un link interno che lo usa non ferma il build: funziona, con un passaggio in più. Meglio correggere il link. Un vecchio indirizzo scritto solo in `public/_redirects` il build invece non lo conosce: un link interno che lo usa lo ferma, come ogni link rotto.

## Come sono fatti i test

`test/helpers/spy-worker.ts` avvia Wrangler con i file veri e `wrangler.jsonc`, ma al posto del Worker del sito mette una "spia" che risponde a tutto con un'intestazione riconoscibile. Così si sa con certezza quali richieste invocano il Worker. La spia viene scritta in `.wrangler/` quando partono i test: non fa parte del build e il codice del sito non sa che esiste.
