# Cookie e consenso

**Se il sito usa solo cookie tecnici, il banner non compare**: è la situazione della base. Compare da solo quando nel registro entra un cookie di un'altra categoria.

## Come funziona

- **`site/cookies.ts`** è il registro: ogni cookie che il sito imposta davvero deve essere lì. Da quell'elenco nascono il banner e le tabelle nella finestra delle preferenze. Un test confronta i cookie reali con il registro.
- **Categorie**: `necessary` (sempre attiva), `preferences`, `analytics`, `marketing`. Tutte tranne la prima sono spente finché la persona non accetta.
- **Il banner** segue le [Linee guida del Garante del 10 giugno 2021](https://www.garanteprivacy.it/home/docweb/-/docweb-display/docweb/9677876): "Rifiuta" ha la stessa evidenza di "Accetta", chiuderlo con la X equivale a rifiutare, il sito resta usabile, la scelta vale 6 mesi.
- **Tastiera e screen reader**: il banner non è una finestra che blocca la pagina. Riceve il focus solo se nessuno sta usando la pagina, con Tab se ne esce, e alla chiusura il focus torna dov'era prima di usarlo; se non era su nulla, il Tab successivo riparte dall'inizio della pagina. La finestra delle preferenze invece è modale e il focus non ne esce finché è aperta. La libreria da sola farebbe il contrario per il banner: `app/utils/consent-focus.ts`.
- **Se cambiano privacy o cookie policy** in modo sostanziale, aumenta `policyVersion` in `site/site.ts`: la scelta viene chiesta di nuovo.
- **Quando il consenso viene revocato** i cookie di quella categoria presenti nel registro vengono cancellati e la pagina si ricarica, perché uno script già in memoria non si può togliere in altro modo.

### Cookie della base

| Nome          | A cosa serve                 | Durata | Categoria |
| ------------- | ---------------------------- | ------ | --------- |
| `cc_cookie`   | Ricorda le scelte sui cookie | 6 mesi | Tecnico   |
| `i18n_locale` | Ricorda la lingua            | 1 anno | Tecnico   |

`cc_cookie` viene creato solo se c'è il banner. Inoltre il router salva nella memoria della scheda (`sessionStorage`) la posizione di scorrimento: è un dato tecnico, resta nel browser e sparisce alla chiusura.

### Safari

Safari cancella dopo **7 giorni** i cookie scritti da JavaScript: il banner tornerebbe ogni settimana. Per questo, dopo ogni scelta, il browser manda il consenso a `POST /api/consent` e il server riscrive lo stesso cookie, che dura così 6 mesi. Il server ricostruisce il valore dai campi controllati e non lo conserva. Se la richiesta non riesce, la scelta resta comunque valida nel browser. Browser e server scrivono **lo stesso** cookie: stesso nome, stesso percorso e nessun attributo `Domain`. Per questo in `app/utils/consent-config.ts` `domain` è vuoto: con il valore predefinito della libreria i cookie diventerebbero due.

> **Non verificato su Safari.** I test controllano, in Chromium, che il cookie venga riscritto dal server con durata e attributi giusti. Il comportamento reale di Safari dopo 7 giorni **non è stato provato**: va controllato su un iPhone o un Mac alla prima occasione, su un sito con il banner attivo.

## Aggiungere un servizio di terze parti

Statistiche, mappe, video, chat: ognuno fa partire richieste verso altri. Prima chiediti se serve: spesso basta un link.

**1. Dichiara il servizio** in `site/site.ts`. I domini vanno solo qui: la CSP si estende da sola.

```ts
thirdPartyServices: [
  {
    id: 'statistiche',
    name: 'Nome del servizio',
    category: 'analytics',
    csp: { 'script-src': ['https://stats.example'], 'connect-src': ['https://stats.example'] },
  },
],
```

In `script-src` serve **ogni dominio scritto per intero** (`https://www.googletagmanager.com`): `yarn lint` e il build rifiutano `https://*.dominio`, `*`, `https:`, `blob:`, `data:`, `'strict-dynamic'` e le altre parole chiave. Un `*.dominio` comprende anche file caricati da altri: `*.googleapis.com` contiene `storage.googleapis.com`, dove chiunque può pubblicare uno script. Se la documentazione del servizio propone un jolly, guarda nella scheda Rete del browser da quali domini arrivano davvero gli script ed elencali uno per uno. Nelle altre direttive, dove non arriva codice (`connect-src`, `img-src`, `frame-src`…), il jolly è ammesso: le statistiche di Google, per esempio, scrivono su `https://*.google-analytics.com`.

Per una mappa usa quella incorporata in un `<iframe>` (`frame-src`) oppure MapLibre, con il suo file worker copiato nel sito. L'API JavaScript di Google Maps chiede `'unsafe-eval'` e `blob:` ([fonte](https://developers.google.com/maps/documentation/javascript/content-security-policy)): non è compatibile con questa base.

**2. Aggiungi i suoi cookie** in `site/cookies.ts`, con testi IT/EN. L'elenco ufficiale è nella documentazione del servizio; i nomi variabili finiscono con `*` (es. `_ga_*`). Il banner propone solo le categorie presenti nel registro: se manca quella del servizio, il build si blocca.

**3. Caricalo solo dopo il consenso**:

```ts
const { status } = useConsentScript('statistiche', 'https://stats.example/script.js')
```

`status` vale `waiting` finché manca il consenso. Per un contenuto incorporato (mappa, video) usa `hasConsent` e mostra un'alternativa:

```vue
<iframe v-if="hasConsent('marketing')" … />
<p v-else>
  Per vedere la mappa accetta i cookie.
  <button type="button" @click="showPreferences">Scegli le preferenze</button>
</p>
```

**4. Metti in ogni pagina** (di solito nel footer) il modo per cambiare idea:

```vue
<script setup lang="ts">
const { isNeeded, showPreferences } = useConsent()
</script>
<button v-if="isNeeded" type="button" @click="showPreferences">Preferenze cookie</button>
```

**5. Aggiorna** privacy e cookie policy, aumenta `policyVersion` e, se il fornitore è fuori dalla UE, indica la base del trasferimento.

**6. Prova** con `yarn build` e `yarn preview`: nessuna richiesta esterna prima del consenso, nessun errore CSP dopo.

Se il servizio pretende script inline o `'unsafe-inline'`, non è adatto: cercane un altro.

## Aspetto del banner

Solo con le variabili CSS in `app/assets/css/consent.css`, già collegate ai colori di `main.css`. "Accetta" e "Rifiuta" devono restare **identici**: stesso colore, dimensione e posizione. I testi sono in `i18n/locales/*/base.json`, sotto `consent`; per cambiarli in un progetto riscrivi la stessa chiave in `project.json`.

## Vietato

- Caricare script, font, mappe o video esterni prima del consenso, o senza dichiararli.
- Caselle già selezionate, "Rifiuta" nascosto o meno visibile, blocco del sito per chi rifiuta (_cookie wall_).
- Considerare consenso lo scorrimento della pagina.
- Far tornare il banner prima di 6 mesi se le informative non sono cambiate.
- Mettere in `necessary` un cookie che non serve al funzionamento, solo per evitare il banner.
- Strumenti che aggiungono script da soli nella dashboard di Cloudflare: [DEPLOY.md](DEPLOY.md#10-impostazioni-del-dominio).

## Riferimenti

Art. 122 del Codice Privacy (D.Lgs. 196/2003), artt. 4, 7, 13 GDPR, Linee guida del Garante del 10 giugno 2021. I testi vanno verificati da un legale o da un DPO.
