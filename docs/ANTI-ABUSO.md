# Protezione da abusi e spam

Ogni endpoint che invia email, crea qualcosa o può essere preso di mira dai bot passa da un unico modulo, `server/utils/abuse/`. **Nessun endpoint ha controlli propri o li salta**: un test fallisce se un endpoint non `GET` non usa `defineProtectedHandler`.

## I livelli

Dal più economico al più costoso. Se uno blocca la richiesta, i successivi non partono. I numeri di questa pagina sono quelli della base: in un progetto valgono quelli in `site/limits.ts`.

| #   | Controllo                                                                                                                                                                         | Dove                            | Risposta                                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------- |
| 0   | Metodo, origine, tipo di contenuto, dimensione (contata mentre si legge)                                                                                                          | `server/worker-entry.ts`        | `405`, `403`, `415`, `413`               |
| 1   | Regola WAF di Cloudflare, configurata nella dashboard                                                                                                                             | Cloudflare                      | `429` di Cloudflare                      |
| 2   | Raffiche: 20 richieste al minuto per IP e per endpoint. Veloce ma approssimato, separato per ogni data center. Solo scritture, salvo [`readBurst`](#raffiche-anche-sulle-letture) | binding `BURST_LIMITER`         | `429`                                    |
| 3   | Quote precise: per IP, per email, totale giornaliero di email. Uguali in tutto il mondo                                                                                           | Durable Object `Limiter`        | `429`; `503` per il tetto di email       |
| 4   | ALTCHA: il dispositivo risolve un piccolo calcolo. Vale una volta, 10 minuti, per un solo endpoint                                                                                | `abuse/altcha.ts`               | `400`                                    |
| 5   | Campo trappola, tempo minimo di compilazione (3 secondi), token del form legato alla sua challenge ALTCHA                                                                         | endpoint, `abuse/form-token.ts` | successo finto o `400`                   |
| 6   | Contenuto: lunghezze, caratteri, link, dominio email che può ricevere posta                                                                                                       | schema, `abuse/email-domain.ts` | `400`; successo finto se è spam evidente |
| 7   | Email sicura: mittente e destinatario fissi, testo sempre come testo, niente a capo nei campi                                                                                     | `server/utils/email/`           | —                                        |

Il livello 1 sta fisicamente davanti a tutti gli altri. Le quote per IP si contano prima di verificare ALTCHA, quelle per email dopo.

**Cosa vede chi viene bloccato.** Solo tre errori generici (`invalid`, `rate_limited`, `unavailable`), mai quale controllo è scattato. Fa eccezione il livello 0, che risponde con lo stato HTTP del suo controllo (`403`, `405`, `413`, `415`): riguarda la forma della richiesta, che chi la invia conosce già. Il successo finto fa credere al bot di esserci riuscito: arriva con un ritardo simile a quello di un invio vero, per non farsi riconoscere. Il motivo vero è solo nei log.

**Se i contatori non rispondono** entro un secondo: `503`, nessuna email. Mai proseguire senza controlli.

**Indirizzo IP.** Si legge solo da `CF-Connecting-IP`, che imposta Cloudflare; `X-Forwarded-For` e simili si ignorano perché li può scrivere chiunque. Per IPv6 conta il blocco `/64`, cioè di solito un'intera casa o ufficio.

**Email.** Maiuscole e alias contano come lo stesso indirizzo: `A@x.it`, `a@x.it` e `a+1@x.it` condividono il limite. Per `gmail.com` e `googlemail.com`, e solo per loro, non contano nemmeno i punti: `anna.rossi@gmail.com` e `annarossi@googlemail.com` sono la stessa casella ([fonte](https://support.google.com/mail/answer/7436150)), e senza questa regola basterebbe spostare un punto per moltiplicare il limite. Riguarda solo il conteggio: le email partono sempre verso l'indirizzo com'è stato scritto. Il rovescio della medaglia: chi invia tre messaggi usando l'indirizzo di un altro gli impedisce di usare il form fino al giorno dopo. Restano visibili email e telefono.

## Un invio, passo per passo

Ogni invio del form consuma le quote in quest'ordine:

| Ordine | Cosa si consuma                         | Oggetto                      |
| ------ | --------------------------------------- | ---------------------------- |
| 1      | `contactPerIp`                          | Quello dell'IP               |
| 2      | La soluzione ALTCHA, segnata come usata | Uno di 16, in base al codice |
| 3      | `contactPerSender`                      | Quello dell'indirizzo email  |
| 4      | Tetto giornaliero di email              | Uno per tutto il progetto    |

Non c'è una transazione unica: **se un passo blocca la richiesta, quelli prima restano consumati.** È voluto, perché altrimenti chi attacca potrebbe riprovare senza limiti. In pratica:

- un messaggio con un errore visto solo dal server conta comunque tra gli invii di quell'IP. Il form controlla i campi prima di inviare, quindi a una persona succede di rado;
- se il servizio email non risponde, il posto nel tetto giornaliero resta occupato: non si può sapere se l'email è partita. Meglio un'email in meno che superare la quota.

### Quanto costa un invio

| Evento                                           | Chiamate al Durable Object |
| ------------------------------------------------ | -------------------------- |
| Apertura del form (richiesta della verifica)     | 2                          |
| Invio riuscito                                   | 4                          |
| Risposta automatica, se accesa                   | +2                         |
| Ogni invio tentato a tetto raggiunto             | +1, fino a +4 con l'avviso |
| Pulizia dei dati scaduti, per ogni oggetto usato | +1 a ogni scadenza         |

La pulizia è una sveglia dell'oggetto: suona quando scade il dato più vecchio e, se ne restano altri, si riprogramma. L'oggetto di un IP che ha aperto il form e inviato un messaggio ne ha quindi due (dopo 10 minuti e dopo 24 ore).

Il piano gratuito ne ammette 100.000 al giorno: un sito normale resta molto sotto.

## Proteggere un nuovo endpoint

**1. Limiti** in `site/limits.ts`:

```ts
request: { endpoints: { '/api/register': { contentTypes: ['application/json'], maxBodyBytes: 8 * KIB } } },
quotas: {
  registerPerIp: { windows: [{ limit: 5, seconds: HOUR }] },
  // Più finestre: valgono tutte insieme
  verifyPerRecipient: { windows: [{ limit: 3, seconds: HOUR }, { limit: 5, seconds: DAY }] },
},
lockouts: { loginPerAccount: { maxFailures: 10, windowSeconds: 15 * MINUTE, blockSeconds: 15 * MINUTE } },
altcha: { purposes: ['contact', 'register'] },
```

Chi non compare in `endpoints` usa le regole più strette: JSON, 16 KB, solo dalle pagine del sito. Le raffiche dei percorsi non elencati si contano tutte insieme, su un solo contatore per IP: un endpoint con una parte variabile (`/api/ordini/123`) va dichiarato con `/**` per avere il suo.

**2. Endpoint** in `server/api/register.post.ts`:

```ts
import { z } from 'zod'
import { SUCCESS, defineProtectedHandler } from '../utils/abuse/protected-handler'

const schema = z.strictObject({
  email: z.email().max(254),
  altcha: z.string().max(4000).optional(),
  formToken: z.string().max(200).optional(),
})

export default defineProtectedHandler({
  purpose: 'register', // per ALTCHA deve essere tra altcha.purposes
  async handler({ guard, readJson }) {
    await guard.enforceQuota('registerPerIp', guard.ip)
    const { email, altcha, formToken } = await readJson(schema)
    await guard.enforceAltcha(altcha)
    await guard.enforceFormToken(formToken)
    // Oltre il limite per destinatario: stesso successo di sempre, senza inviare nulla
    await guard.enforceQuota('verifyPerRecipient', { email }, 'fake_success')
    // …
    return SUCCESS
  },
})
```

Nel browser: `const { prepare, getProof, reset } = useAltcha('register')`.

**3. Test**: almeno "il limite scatta al numero giusto" e "senza ALTCHA viene rifiutato". Esempi in `test/unit/contact/contact-endpoint.test.ts`. Che una richiesta malformata non provochi un errore del server lo prova già `test/e2e/api/malformed.spec.ts`, su ogni route `/api/` trovata nel build; se l'endpoint è dietro un accesso, dagli una sessione con `apiProbe` in `test/e2e/project-setup.ts`.

### Form classici e altri formati

`readJson(schema)` legge il JSON. Un endpoint che deve ricevere un form HTML classico (es. il ritorno di un accesso con un servizio esterno) lo dichiara in `site/limits.ts` con `contentTypes: ['application/x-www-form-urlencoded']` e usa `readForm(schema)`: stessi controlli e stessa risposta generica. I valori arrivano come testo e un campo ripetuto rende la richiesta non valida. Per i file si legge il body con le funzioni di h3, dopo le quote.

Senza altre indicazioni si possono dichiarare JSON, form (`application/x-www-form-urlencoded`, `multipart/form-data`), `application/octet-stream`, PDF e immagini JPEG, PNG e WebP. Un altro formato va scritto con il motivo, un tipo alla volta e senza `*`:

```ts
'/api/ricevute': {
  contentTypes: [
    'application/pdf',
    { type: 'image/heic', reason: 'Foto scattate con iPhone, convertite prima di salvarle' },
  ],
  maxBodyBytes: 5 * 1024 * KIB,
},
```

Il tipo lo dichiara chi invia: serve a rifiutare presto ciò che l'endpoint non sa leggere, non a sapere cosa c'è nel file. L'endpoint controlla sempre i primi byte, e non serve mai un file ricevuto con il tipo dichiarato da chi l'ha caricato: un `text/html` o un `image/svg+xml` può contenere script.

### Raffiche anche sulle letture

Le letture (`GET` e `HEAD`) di norma non hanno limiti: in un sito vetrina non costano nulla oltre alla richiesta. In una web app ogni lettura dell'area riservata interroga il database, e a volte R2: un solo client può consumarne la quota. Per quei percorsi si aggiunge `readBurst` in `site/limits.ts`:

```ts
'/api/account/**': {
  contentTypes: ['application/json'],
  maxBodyBytes: 16 * KIB,
  readBurst: { binding: 'READ_LIMITER', limit: 200, periodSeconds: 60 },
},
```

e il binding in `ratelimits` di `wrangler.jsonc`, **in ogni ambiente**, con gli stessi valori e un `namespace_id` diverso per ognuno ([come sceglierlo](DEPLOY.md#scegliere-i-namespace_id)); poi `yarn cf:types`. `yarn lint` controlla che ci sia e che coincida. Se poi togli la regola, togli anche il binding: `yarn lint` rifiuta quelli che nessuna regola usa.

- **Il conto è separato da quello delle scritture**: chi ha letto troppo può ancora inviare. Tutti i percorsi della stessa regola condividono un contatore per IP.
- **`/api/account/**` non comprende `/api/account`**: se esiste, dichiaralo a parte. Una regola più specifica senza `readBurst`, per esempio quella di un upload, non toglie il limite di quella più larga.
- **Oltre il limite** la risposta è il solito `429` in JSON, con `Retry-After`. Va bene per un'API; su una pagina chi la apre vedrebbe il JSON: per le pagine si dichiara un [gruppo](#le-pagine-di-unarea).
- **Non vale per le chiamate interne**: una pagina resa dal Worker che legge `/api/account/…` con `useFetch` non passa da qui. Se è la pagina a interrogare il database, il percorso da limitare è il suo: [le pagine di un'area](#le-pagine-di-unarea).
- Come il resto del livello 2 è approssimato, è separato per ogni data center e in `yarn dev` è spento.

#### Le pagine di un'area

Una pagina ha un indirizzo per lingua, e spesso un nome diverso in ognuna (`/it/area-riservata/sicurezza`, `/en/members/security`). Invece di una regola per indirizzo si dichiara un **gruppo** in `request.pages`, accanto a `endpoints`, con i percorsi scritti **senza la lingua**. Per un'area in due lingue:

```ts
pages: {
  account: {
    // /it/area-riservata, /en/members e tutto ciò che sta sotto
    paths: ['/area-riservata', '/area-riservata/**', '/members', '/members/**'],
    readBurst: { binding: 'PAGE_LIMITER', limit: 120, periodSeconds: 60 },
  },
},
```

Il binding va in `ratelimits` come quello di un endpoint: in ogni ambiente, con gli stessi valori, e `yarn lint` lo controlla. Di serie non c'è nessun gruppo, e nessuna lettura di pagina si conta.

- **Un contatore solo per tutto il gruppo**, per IP: le pagine elencate contano insieme, in tutte le lingue. Il nome del gruppo (minuscole, cifre e trattini) è quello che compare nei log, in `purpose`: `pages:account`.
- **I percorsi** si scrivono come quelli degli endpoint: esatti, oppure con `/**` finale, che non comprende il percorso stesso. `/members` vale per `/en/members`, per `/it/members` e per `/members`: se le lingue hanno lo stesso nome basta scriverlo una volta. Un percorso scritto con la lingua (`/it/area-riservata`) vale solo per quella. Scrivere l'indirizzo in un altro modo (una barra in più, una lettera codificata) non lo toglie dal gruppo.
- **Non accettano scritture**: Nuxt rende una pagina con qualunque metodo, quindi chi ha finito il limite la leggerebbe con un `POST`. Su questi percorsi ogni metodo diverso da `GET` e `HEAD` riceve un `405` con `Allow: GET, HEAD`, senza arrivare a Nuxt. Restano fuori i percorsi sotto `/api/` e gli endpoint dichiarati in `request.endpoints`, che seguono le loro regole. Se sotto quei percorsi un gestore in `server/routes/` riceve scritture (es. il ritorno di un accesso esterno a `/area-riservata/ritorno`), va quindi dichiarato lì, come [ogni endpoint che riceve dati](#proteggere-un-nuovo-endpoint). Chi non dichiara gruppi non trova nulla di cambiato.
- **Conta solo ciò che arriva al Worker**: le pagine rese a ogni richiesta, con o senza SSR (`ssr: false`), e gli indirizzi inesistenti sotto quei percorsi. Una pagina prerenderizzata è un file: Cloudflare la serve senza passare dal Worker, quindi lì il limite non vale, e non serve.
- **Non sostituisce `readBurst` sugli endpoint**: dopo la prima pagina Nuxt naviga nel browser e al Worker chiede solo i dati, da `/api/…`. Un'area riservata vuole entrambi. Se un endpoint con `readBurst` copre lo stesso indirizzo vale la sua regola: una lettura si conta una volta sola.
- **Oltre il limite** chi apre la pagina nel browser riceve un `429` con una pagina essenziale: un titolo e una riga di testo nella lingua dell'indirizzo, o in quella predefinita se l'indirizzo non ne ha una. Ha `Retry-After` e `no-store`, come ogni altro rifiuto. Chi non chiede una pagina (`fetch()`, un programma: `Accept` senza `text/html`) e ogni percorso sotto `/api/` ricevono il `429` in JSON.
- **Non è la pagina di errore del progetto**, di proposito. Quella la prepara Nuxt, e chi insiste oltre il limite farebbe lavorare il Worker quanto una pagina vera: in locale più di una pagina `ssr: false`, cioè più che senza limite. La pagina del limite è testo fisso, scritto dal Worker in `server/utils/abuse/limited-page.ts`: non esegue codice del progetto, non legge la sessione e non contiene nulla della richiesta. È senza grafica, come la pagina di errore della base. Tieni il limite largo abbastanza perché una persona non la incontri: conta anche chi ricarica, e vale il conto qui sotto.

**Quando no.** Il rischio è bloccare chi non fa nulla di male: un ufficio, una scuola o molti telefoni della stessa rete mobile escono da **un solo IP**, e una pagina può fare 5 o 10 letture a visita, che raddoppiano con i ricaricamenti. Conta le letture della pagina più pesante e moltiplica per le persone che possono usarla insieme dietro lo stesso IP: con 10 letture a pagina, 200 al minuto sono 20 pagine al minuto per tutto l'ufficio. Nel dubbio parti largo, e guarda nei log gli eventi `abuse_block` con `reason` `burst` e il nome della regola in `purpose`. Per un limite preciso per persona, e non per IP, usa una quota sull'account: `guard.enforceQuota('letture', { key: 'account:123' })`, che però costa una chiamata al Durable Object a ogni lettura.

#### Gli indirizzi che non esistono

In un progetto con pagine rese dal Worker, un indirizzo che non esiste arriva comunque a Nuxt, che prepara la pagina di errore: al Worker costa quanto una pagina vera e, fuori dai gruppi dichiarati, non ha un limite. Cosa può fare un progetto:

- **Un gruppo per tutto ciò che sta sotto le lingue**, con un contatore suo:

  ```ts
  pages: {
    account: { paths: ['/account', '/account/**'], readBurst: { binding: 'PAGE_LIMITER', limit: 300, periodSeconds: 60 } },
    // Ogni altro indirizzo sotto /it e /en, anche quelli che non esistono
    sito: { paths: ['/it', '/it/**', '/en', '/en/**'], readBurst: { binding: 'SITE_LIMITER', limit: 600, periodSeconds: 60 } },
  },
  ```

  Il gruppo più preciso continua a valere per le sue pagine, con il suo conto: `/it/account/profilo` è di `account`, `/it/pagina-inesistente` di `sito`. **Effetti sulle pagine normali**: tutte le pagine sotto le lingue che arrivano al Worker contano insieme, per IP, e oltre il limite chi naviga vede la pagina "troppe richieste" anche su quelle pubbliche; le scritture verso quei percorsi ricevono `405`. Le pagine prerenderizzate non contano, perché non passano dal Worker. Il limite va scelto largo: vale ciò che è scritto in "Quando no", qui sopra.

- **`/**` da solo non è ammesso**, di proposito: `yarn lint` lo rifiuta. Conterebbe insieme alle pagine ogni altra lettura che arriva al Worker (le API senza una regola loro, i file mancanti, l'icona del sito) e toglierebbe le scritture a ogni percorso fuori da `/api/`.

- **Resta scoperto** ciò che sta fuori dalle lingue: `/qualcosa`, `/wp-login.php`, `/IT/contatti`, un file che manca in `/_nuxt/`. Gli indirizzi più battuti li ferma, prima del Worker, la [regola WAF contro i bot](#regola-waf-contro-i-bot-che-cercano-falle); ogni altro costa una richiesta e una pagina di errore, e per quelli vale [ciò che questi controlli non fermano](#cosa-questi-controlli-non-fermano). Un sito con tutte le pagine prerenderizzate può far rispondere Cloudflare con un 404 statico a chi naviga (`assets.not_found_handling` in `wrangler.jsonc`), senza passare dal Worker.

### I metodi di `guard`

Quelli `enforce…` interrompono la richiesta con la risposta generica; gli altri restituiscono l'esito e lasciano decidere.

| Metodo                                             | Uso                                                                                     |
| -------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `enforceQuota(nome, chi, risposta?)`, `consume(…)` | Quote. `chi` è `guard.ip`, `{ email }` oppure `{ key: 'account:123' }`                  |
| `lockStatus`, `recordFailure`, `clearFailures`     | Blocco temporaneo dopo troppi fallimenti, es. login                                     |
| `enforceAltcha(payload)`, `checkAltcha(payload)`   | Verifica anti-bot. Per chiederla solo a volte: controlla prima `lockStatus` o `consume` |
| `enforceFormToken(token)`                          | Tempo minimo e scadenza del form. Solo dopo ALTCHA: il token vale con quella soluzione  |
| `enforceEmailDomain(email)`                        | Il dominio può ricevere posta? Fa una richiesta DNS: sempre dopo ALTCHA e quote         |
| `claimOnce(ambito, id, secondi)`                   | Vero solo la prima volta: evita doppioni, es. eventi di un webhook                      |

L'ordine conta: prima le quote per IP, poi ALTCHA, poi il resto.

### Endpoint chiamati da un altro server

Un webhook non ha un'origine del sito né ALTCHA. L'esenzione va dichiarata, con il motivo:

```ts
'/api/webhooks/brevo': {
  contentTypes: ['application/json'],
  maxBodyBytes: 64 * KIB,
  origin: { exempt: true, reason: 'Webhook di Brevo, autenticato con un segreto' },
},
```

Restano validi raffiche, dimensione massima e quota per IP. Un servizio esterno chiama sempre dagli stessi pochi indirizzi: se 20 richieste al minuto non bastano, aggiungi un binding a `ratelimits` in `wrangler.jsonc` (in ogni ambiente, ognuno con [il suo `namespace_id`](DEPLOY.md#scegliere-i-namespace_id)) e indicalo qui con `burstBinding: 'WEBHOOK_LIMITER'`. L'endpoint deve verificare **per prima cosa** il segreto, letto da un'intestazione (mai dall'indirizzo) e confrontato in tempo costante.

## Registrare eventi del progetto

Il codice di un progetto scrive nei log solo con `logEvent()`, che accetta un elenco chiuso di nomi e di campi: un dato personale non ci finisce per distrazione. Un progetto aggiunge i propri **nomi**, mai campi.

`yarn lint` lo fa rispettare: in `server/`, `app/` e `shared/` un `console.warn()` o un `console.error()` diretto è un errore, perché tutto ciò che il Worker scrive con `console` finisce nei log di Cloudflare, anche dal codice di `app/` quando la pagina è renderizzata sul server. Un'eccezione vera si dichiara sulla riga, con il motivo: `// eslint-disable-next-line no-console -- <motivo>`. Nella base sono tre: `logEvent()` stesso, il gestore degli errori (`server_error`) e il provider email `console`, che esiste solo in locale.

**1. Dichiara il nome** in `site/log-events.ts`, che è un file del progetto:

```ts
export const logEvents = defineLogEvents(['hibp_unavailable', 'cleanup_finished'])
```

Parole di minuscole e cifre unite da un trattino basso, con una lettera all'inizio e al massimo 50 caratteri. Non può essere un nome già usato dalla base, `server_error` e `undeclared_event` compresi. Un nome sbagliato, ripetuto o già usato dalla base ferma `yarn lint`, `yarn typecheck`, `yarn dev` e il build.

**2. Scrivi l'evento** dal codice in `server/`:

```ts
import { logEvent } from '../utils/abuse/log'
import { describeError } from '../utils/http/describe-error'

try {
  // … chiamata a Have I Been Pwned
} catch (error) {
  logEvent({ event: 'hibp_unavailable', purpose: 'register', detail: describeError(error).type })
}
```

Un nome non dichiarato o un campo in più è un errore di `yarn typecheck`. Dove i tipi non arrivano (`...oggetto`, una variabile) ci pensa `logEvent()`, senza mai far fallire la richiesta:

- un campo fuori elenco o del tipo sbagliato non viene scritto, e nemmeno un `ip` che non è un'impronta;
- un testo oltre 300 caratteri, quasi sempre un messaggio d'errore o una risposta intera, diventa `[oltre 300 caratteri]`. Per un elenco di nomi scritti nel codice, come le variabili mancanti di `config_error`, c'è `splitNames()`: lo divide in più righe, senza perdere nomi;
- al posto di un evento non dichiarato resta la riga `{"event":"undeclared_event"}`, senza nulla di ciò che è arrivato. Se la vedi nei log, c'è un errore nel codice.

| Campo     | Cosa ci va                                                                     |
| --------- | ------------------------------------------------------------------------------ |
| `reason`  | Il controllo o il motivo, con parole fisse nel codice: `quota:registerPerIp`   |
| `purpose` | Endpoint o scopo, con un nome fisso: `register`                                |
| `ip`      | Solo l'impronta di `hashForLog()`, mai l'indirizzo                             |
| `detail`  | Dettaglio tecnico: tipo di errore, codice HTTP (`http_503`), nomi di variabili |
| `count`   | Quante cose: un intero da zero in su                                           |

`count` serve a contare, per esempio le righe cancellate da una pulizia:

```ts
logEvent({ event: 'cleanup_finished', purpose: 'sessions', count: deletedRows }) // giusto
logEvent({ event: 'cleanup_finished', purpose: 'sessions', count: userId }) // sbagliato: indica una persona
```

Mai numeri di telefono, identificativi o orari: sono interi validi e nessun controllo può distinguerli da un conteggio.

**Mai**, in nessun campo: email, nomi di persone, testi scritti dagli utenti, IP in chiaro, token, segreti, identificativi di account, indirizzi di pagine con parti variabili. Nemmeno il messaggio di un errore (`error.message`), che può contenerli: usa `describeError(error).type`.

Il **contenuto** di un testo ammesso resta responsabilità di chi scrive: nessun controllo automatico può fermare `detail: email`. Come rete in più, `yarn test:e2e` rilegge i log prodotti dai suoi test e fallisce se una riga ha un nome non dichiarato, un campo in più o del tipo sbagliato, un'email o un IP. Vede però solo gli eventi che i test fanno scattare, e non riconosce un nome o un testo: per ogni evento nuovo aggiungi un test che lo provochi e verifichi la riga scritta.

## Regolare i limiti

Tutto in `site/limits.ts`, dove accanto a ogni valore c'è il motivo. Le modifiche valgono dal deploy successivo.

| Se succede questo                                   | Cambia                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------- |
| Persone vere bloccate dallo stesso ufficio o evento | `contactPerIp` più alto                                                         |
| Spam che passa                                      | `altcha.levels` più alti, `contactPerIp` più basso, `blockDisposable: true`     |
| Verifica lenta sui telefoni vecchi                  | `altcha.levels` più bassi                                                       |
| Il progetto invia anche email di sicurezza          | `email.ceilings.notification` sotto `dailyCap`, per riservare loro dello spazio |
| Piano Brevo a pagamento                             | `email.dailyCap`                                                                |

- **`burst`** e ogni `readBurst` devono coincidere con `ratelimits` in `wrangler.jsonc`: lo controlla `yarn lint`. Anche ogni `burstBinding`, compreso quello di `request.defaults`, deve esserci in ogni ambiente: senza, il Worker risponde 503 a ogni invio che segue quella regola.
- **Un binding di `ratelimits` che nessuna regola usa** ferma `yarn lint`: sembra un limite, ma non conta nulla. Si toglie da ogni ambiente (poi `yarn cf:types`), oppure si dichiara la regola che lo usa, con `burstBinding` o `readBurst`. `BURST_LIMITER` resta sempre: è quello di `burst`. Un binding che il codice del progetto chiamasse da sé (`env.MIO_LIMITER.limit(…)`) non è previsto e il controllo lo rifiuta come gli altri: un conteggio del progetto si dichiara come regola, oppure come quota in `quotas`.
- **Nessuna finestra oltre 24 ore**: lo impedisce lo schema, perché l'informativa privacy promette quel massimo.
- **Difficoltà ALTCHA.** Sale da sola di livello quando un IP o tutto il sito chiedono molte verifiche. Il terzo livello è il **tetto massimo**: circa 2–3 secondi su un computer recente, di più su un telefono economico. Non alzarlo senza provarlo su un dispositivo lento.
- **`blockDisposable: true`** rifiuta gli indirizzi usa e getta con un elenco open source (`disposable-email-domains-js`). Pesa circa 70 KB compressi sul Worker, solo se acceso. Si aggiorna con le dipendenze.

### Tetto giornaliero di email

`dailyCap` (250) sta sotto la quota gratuita di Brevo (300). Le classi hanno soglie diverse sullo **stesso** contatore: la risposta automatica si ferma a 150, la notifica del form e le email di sicurezza a 250. Raggiunto il tetto, chi scrive vede email e telefono.

**Il titolare riceve un avviso**, al massimo uno al giorno per ogni caso:

- quando finisce il tetto globale. È l'unica email oltre `dailyCap`: per questo il tetto sta sotto la quota del provider;
- quando una classe si ferma alla propria soglia e le altre no: per esempio la notifica del form, se l'hai abbassata per riservare spazio alle email di sicurezza. Parte alla prima email che non è partita e conta nel tetto globale come le altre. Con soglia `0` la classe è spenta di proposito e non parte nulla.

Se il provider rifiuta l'avviso si riprova alla prossima email bloccata, non prima di 10 minuti e per 3 volte al giorno in tutto. Se invece non risponde non si riprova, perché l'avviso potrebbe essere arrivato: resta la riga `email_error` nei log, accanto a `email_cap_reached`.

## Risposta automatica

È il rischio più grosso, per questo è spenta: chiunque potrebbe scrivere nel form l'indirizzo di un'altra persona e farle arrivare email dal tuo dominio. Bastano poche segnalazioni di spam per rovinarne la reputazione.

Se la accendi (`email.autoReply` in `site/site.ts`): al massimo una al giorno per indirizzo, solo dopo tutti i controlli, con testo fisso che **non contiene** nome né messaggio di chi scrive. Non cambiare queste tre cose.

## Configurare Cloudflare

### Regola WAF contro i bot che cercano falle

Appena un dominio è online, molti bot vi cercano le falle di altri sistemi: `/wp-login.php`, `/.env`, `/.git/config`. Qui non trovano nulla, ma ogni indirizzo che non è un file **arriva al Worker**, che deve rispondere 404: è una richiesta tolta alle 100.000 al giorno del piano gratuito, che sono **di tutto l'account**. Un bot insistente, o uno per ogni sito, può esaurirle, e da quel momento form e pagine dinamiche si fermano fino a mezzanotte UTC, **in tutti i progetti**. Questa regola li ferma prima del Worker. Consigliata per ogni sito.

È una _custom rule_, diversa dalla regola di rate limiting qui sotto: sul piano gratuito se ne possono avere **5** per dominio, e ne basta una ([fonte](https://developers.cloudflare.com/waf/custom-rules/#availability)).

1. Dashboard → il dominio → **Security** → **Security rules** → **Create rule** → **Custom rules**.
2. Nome: `bot`
3. **When incoming requests match** → **Edit expression**, e incolla:

   ```txt
   ends_with(lower(http.request.uri.path), ".php")
   or lower(http.request.uri.path) contains ".php/"
   or ends_with(lower(http.request.uri.path), ".asp")
   or ends_with(lower(http.request.uri.path), ".aspx")
   or ends_with(lower(http.request.uri.path), ".jsp")
   or ends_with(lower(http.request.uri.path), ".sql")
   or starts_with(lower(http.request.uri.path), "/wp-")
   or lower(http.request.uri.path) contains "/wp-admin"
   or lower(http.request.uri.path) contains "/wp-content/"
   or lower(http.request.uri.path) contains "/wp-includes/"
   or starts_with(lower(http.request.uri.path), "/phpmyadmin")
   or starts_with(lower(http.request.uri.path), "/cgi-bin/")
   or (http.request.uri.path contains "/." and not starts_with(http.request.uri.path, "/.well-known/"))
   ```

4. **Then take action**: _Block_
5. **Deploy**

L'ultima riga ferma tutti i file nascosti (`/.env`, `/.git/…`, `/.aws/…`), tranne `/.well-known/`, che serve a certificati e servizi veri. Prima di attivarla:

- **Vale per tutto il dominio, sottodomini compresi.** Se su un altro sottodominio c'è un sito in WordPress o in PHP, lo bloccherebbe: racchiudi l'espressione tra parentesi e mettici davanti `http.host eq "www.azienda.it" and`, con il dominio di questo sito.
- **Se il progetto ha un indirizzo che finisce così**, per esempio un vecchio `/contatti.php` da reindirizzare, togli la riga che lo riguarda: la regola arriva prima anche dei redirect del sito.
- Non serve allungarla all'infinito: ferma il grosso, non chi sceglie un indirizzo inesistente qualunque. Per quello vale [ciò che questi controlli non fermano](#cosa-questi-controlli-non-fermano). L'operatore `matches` (espressioni regolari) sul piano gratuito non c'è.

Poi prova, con il dominio vero:

```sh
curl -sI https://www.azienda.it/.env
curl -sI https://www.azienda.it/it
```

La prima deve dare `403` e la seconda la risposta di sempre. Con `npx wrangler tail --env production` aperto, la prima non deve comparire. Ciò che la regola ferma si vede in **Security** → **Events**.

> **Non verificato sul servizio reale.** Sintassi, numero di regole e azioni vengono dalla documentazione di Cloudflare di dicembre 2026 ([operatori](https://developers.cloudflare.com/ruleset-engine/rules-language/operators/), [funzioni](https://developers.cloudflare.com/ruleset-engine/rules-language/functions/)). In locale le regole WAF non esistono: che l'espressione sia accettata lo dice la dashboard, che le richieste fermate non arrivino al Worker lo dice la prova qui sopra. Che di conseguenza non contino nella quota è la lettura della documentazione, che mette le regole WAF [prima dei Worker](https://developers.cloudflare.com/rules/normalization/) ma non lo scrive in modo esplicito: lo confermano i numeri in dashboard → Workers & Pages → il Worker → Metrics.

### Regola WAF

Il piano gratuito ne permette **una** di questo tipo (_rate limiting_), che conta le richieste per IP su **10 secondi** e blocca per **10 secondi**; nell'espressione si possono usare solo il percorso e il campo dei bot verificati ([fonte](https://developers.cloudflare.com/waf/rate-limiting-rules/)). Ferma le raffiche prima che consumino la quota del Worker, non lo spam lento.

1. Dashboard → il dominio → **Security** → **Security rules** → **Create rule** → **Rate limiting rules**.
2. Nome: `api`
3. **When incoming requests match**: _URI Path_ — _starts with_ — `/api/`
4. **With the same characteristics**: _IP_
5. **When rate exceeds**: `15` richieste in `10 seconds`
6. **Then take action**: _Block_, durata `10 seconds`
7. **Deploy**

Chi compila il form fa due o tre richieste in tutto. Dalla web app in poi, scegli il percorso più esposto.

### Bot Fight Mode

Gratuito, si trova in **Security** → **Settings** → filtro **Bot traffic**. **Consiglio: spento**, da accendere solo durante un attacco.

| A favore                                | Contro                                                                                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Riconosce bot noti senza configurazione | Vale per tutto il dominio: non si possono fare eccezioni, nemmeno con le regole WAF                                                                                |
| Fa sprecare risorse a chi attacca       | Può bloccare chiamate legittime ad API e webhook                                                                                                                   |
| Si attiva con un clic                   | Attiva sempre le _JavaScript Detections_, che **aggiungono uno script alle pagine** e un cookie (`cf_clearance`)                                                   |
|                                         | Lo script inline è vietato dalla nostra CSP: errori in console su ogni pagina. Cloudflare lo gestisce solo con i _nonce_, che le pagine statiche non possono usare |

Fonte: [Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/) e [JavaScript Detections](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/) nella documentazione Cloudflare. Se lo tieni acceso, aggiungi `cf_clearance` in `site/cookies.ts` e nella cookie policy.

## Cosa questi controlli non fermano

I livelli sopra proteggono l'invio di email e la reputazione del dominio. **Non** proteggono le quote giornaliere del piano gratuito, che chi vuole può esaurire con poco. È un limite del piano, non un difetto da correggere nel codice: va conosciuto.

| Cosa si esaurisce                                | Come                                                                                                                                                                                                                                                                                                 | Effetto, fino a mezzanotte UTC                                                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Richieste del Worker (100.000 al giorno)         | Poco più di una richiesta al secondo, da un solo computer, verso un indirizzo che non è un file: una pagina generata dal Worker, `/` con `rootPage: 'worker'`, un indirizzo inesistente. Le letture non passano dai livelli 0–3, salvo dove si dichiara [`readBurst`](#raffiche-anche-sulle-letture) | Errore 1027 su pagine dinamiche e form. Le pagine prerenderizzate restano                          |
| Richieste del Durable Object (100.000 al giorno) | Due indirizzi IP che chiamano `/api/challenge` e `/api/contact` al ritmo ammesso dal livello 2 (20 al minuto per endpoint): ogni richiesta, anche rifiutata con `429`, è almeno una chiamata ai contatori                                                                                            | Il form risponde `503` a tutti e mostra email e telefono                                           |
| Tetto giornaliero di email (250)                 | Chi controlla molti indirizzi (una rete IPv6 `/48` contiene 65.536 blocchi `/64`, ognuno contato come un IP diverso) non è fermato dalle quote per IP: gli restano il calcolo ALTCHA al livello massimo e il tetto                                                                                   | 250 messaggi inutili nella casella del titolare, poi il form chiuso per tutti con email e telefono |

- Anche una richiesta rifiutata dal Worker (`403`, `429`…) è una richiesta del Worker: i livelli 0 e 2 risparmiano lavoro e chiamate ai contatori, non la quota.
- Un indirizzo che non esiste, fuori dai gruppi di pagine, fa preparare al Worker la pagina di errore senza alcun limite: [cosa può fare un progetto](#gli-indirizzi-che-non-esistono).
- La regola WAF conta solo `/api/` e solo raffiche: sotto 15 richieste in 10 secondi un indirizzo ne fa comunque più di 100.000 al giorno.
- **Cosa riduce il danno:** la [regola contro i bot che cercano falle](#regola-waf-contro-i-bot-che-cercano-falle), che toglie il traffico inutile di ogni giorno; prerenderizzare tutte le pagine che non hanno bisogno del Worker, a partire da quella dei contatti (con `rootPage: 'static'` se lo sono tutte), così a quote finite il sito resta visibile con email e telefono; passare al piano a pagamento dei Worker, che non ha il limite giornaliero ma fa pagare l'eccedenza; _Under Attack Mode_ mentre l'attacco è in corso.

## Durante un attacco

Segnali: avviso di tetto raggiunto, molti messaggi inutili, molti _hard bounce_ in Brevo.

1. **Guarda i log**: `npx wrangler tail --env production`, oppure dashboard → Workers & Pages → il Worker → Observability. Ogni blocco è una riga come questa:

   ```json
   { "event": "abuse_block", "reason": "quota:contactPerIp", "purpose": "contact", "ip": "9f2c…" }
   ```

   `ip` è un'impronta: uguale nello stesso giorno per lo stesso indirizzo, ma non permette di risalire a chi è.

2. **Spegni la risposta automatica**, se è accesa: `email.autoReply: false`.
3. **Stringi i limiti**: `contactPerIp` a 1–2 ogni 10 minuti, `altcha.levels` con i valori del secondo livello già nel primo.
4. **Pubblica**: fai un commit di queste modifiche, poi `yarn deploy`, che si rifiuta finché nella cartella c'è qualcosa che non è in un commit.
5. Se il traffico continua a crescere, dashboard → **Security** → **Settings** → **Under Attack Mode**: ogni visitatore vede una pagina di controllo per qualche secondo. È l'ultima risorsa e va spenta appena possibile.
6. **Finito l'attacco**, rimetti i valori di prima e controlla la [reputazione in Brevo](FORM-CONTATTO.md#tenere-docchio-la-reputazione).

Non ruotare `LOG_HMAC_KEY` durante un attacco: azzererebbe tutti i contatori.

## Reputazione del dominio

- Mittente su un **sottodominio dedicato**, con SPF, DKIM e DMARC ([configurazione](FORM-CONTATTO.md#configurare-brevo)).
- DMARC prima in osservazione (`p=none`), poi `quarantine`.
- Rimbalzi e segnalazioni di spam controllati ogni tanto in Brevo.

## Privacy

- IP ed email non vengono mai scritti in chiaro, né nei log né nei contatori delle quote (livello 3): solo impronte HMAC con `LOG_HMAC_KEY`.
- Fa eccezione il conteggio delle **raffiche** (livello 2): al binding di Cloudflare il Worker passa l'IP così com'è (per IPv6 il prefisso /64) insieme al nome del contatore. Non lo salva nessuno dei nostri archivi: lo usa Cloudflare, che quell'IP lo riceve comunque con ogni richiesta, per un contatore che dura quanto la finestra: al massimo un minuto.
- I **contatori** si cancellano da soli alla scadenza della finestra, al massimo dopo 24 ore. La chiave non cambia ogni giorno, altrimenti a mezzanotte ripartirebbero da zero.
- Nei **log** l'impronta dell'IP cambia ogni giorno. Cloudflare li conserva al massimo 7 giorni.
- `invocation_logs: false` in `wrangler.jsonc`: Cloudflare non registra indirizzi visitati, intestazioni o IP di ogni richiesta. Non riattivarlo.
- Base giuridica: legittimo interesse (art. 6.1.f GDPR), già descritta nel [template dell'informativa](legal-templates/README.md).

## In sviluppo e nei test

- `yarn dev` usa contatori **in memoria**, con la stessa logica: si azzerano a ogni riavvio. Il binding `LIMITER` c'è, ma lì le chiamate falliscono. Il livello 2 è spento, perché sta in `server/worker-entry.ts`, che in sviluppo non gira. Questo codice non entra nel build di produzione (un test lo verifica).
- `yarn preview` e `yarn test:e2e` usano il Durable Object vero, emulato da Wrangler.
- I test controllano l'orologio, simulano guasti e allungano i limiti di tempo del Worker (un computer lento li supererebbe senza un guasto) con intestazioni riservate, attive solo con `TEST_HOOKS=true` **e** `APP_ENV=development`. In qualsiasi altro ambiente quella variabile rende invalida la configurazione e gli endpoint rispondono `503`.
- La giurisdizione UE dei contatori non è provabile in locale: [invio di prova](DEPLOY.md#9-invio-di-prova).
