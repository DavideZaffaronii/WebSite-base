# Cookie e consenso

**Se il sito usa solo cookie tecnici, il banner non compare**: è la situazione della base. Compare da solo quando nel registro entra un cookie di un'altra categoria.

## Come funziona

- **`site/cookies.ts`** è il registro: ogni cookie che il sito imposta davvero deve essere lì. Da quell'elenco nascono il banner, le tabelle nella finestra delle preferenze e [quella della cookie policy](#la-tabella-della-cookie-policy). Lo controllano i test e2e: alla fine di ogni test che usa `test` di `test/e2e/support/fixtures.ts`, della base e del progetto, i cookie rimasti nel suo browser (`page`, `context`) e nelle sue richieste senza browser (`request`) si confrontano con il registro, e uno che manca fa fallire il test. Non vede un cookie che il test cancella prima di finire, come quello di una sessione chiusa con il logout, né quelli di un browser o di un gruppo di richieste che il test apre a mano (`browser.newContext()`, `playwright.request.newContext()`): un cookie che compare solo lì va provato anche in un test che non lo fa. Un cookie registrato con il prefisso `__Host-` o `__Secure-` vale anche senza: quei prefissi esistono solo con HTTPS, e in locale il sito imposta lo stesso cookie con il nome nudo. Vale per i percorsi che i test provano: un cookie che compare solo dove nessun test passa (un accesso, un pagamento, uno script caricato dopo il consenso) non lo vede nessuno, quindi quei percorsi vanno provati.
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

In `script-src` serve **ogni dominio scritto per intero** (`https://www.googletagmanager.com`): `yarn lint` e il build rifiutano `https://*.dominio`, `*`, `https:`, `blob:`, `data:`, `'strict-dynamic'` e le altre parole chiave. Lo stesso vale per `worker-src` e `child-src`; per un `<iframe>` usa `frame-src`. Nelle direttive dove non arriva codice (`connect-src`, `img-src`, `frame-src`…) il jolly è ammesso: le statistiche di Google, per esempio, scrivono su `https://*.google-analytics.com`. Se il servizio chiede un jolly anche per gli script: [Un servizio che chiede un jolly](#un-servizio-che-chiede-un-jolly).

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

### Un servizio che chiede un jolly

Un `*.dominio` in `script-src` comprende anche file caricati da altri: `*.googleapis.com` contiene `storage.googleapis.com`, dove chiunque può pubblicare uno script. Per questo non c'è un'eccezione da accendere. In ordine, dalla soluzione più semplice:

1. **Elenca i domini veri.** La documentazione propone spesso un jolly per comodità. Con `yarn preview` apri la scheda Rete del browser, filtra per JS e scrivi uno per uno i domini da cui arrivano gli script, che di solito sono uno o due. Quelli ancora mancanti compaiono come bloccati, e la Console ne dice il nome: ripeti finché non ce ne sono più. Il jolly può restare in `connect-src` e `img-src`.
2. **Incorporalo in un `<iframe>`.** Il suo codice gira nella pagina del fornitore, non nel sito, e qui basta `frame-src`.
3. **Porta lo script nel sito**, come pacchetto npm, se la licenza lo permette: vale `'self'`.
4. **Altrimenti cambia servizio.** Non allargare il controllo in `modules/site/checks.ts`: varrebbe per tutto il sito.

**Esempio: una mappa.** L'API JavaScript di Google Maps chiede `*.googleapis.com`, `'unsafe-eval'` e `blob:` ([fonte](https://developers.google.com/maps/documentation/javascript/content-security-policy)), quindi non è compatibile. Funziona la mappa incorporata, che ha un indirizzo solo:

```ts
thirdPartyServices: [
  {
    id: 'mappa',
    name: 'Google Maps',
    category: 'marketing',
    csp: { 'frame-src': ['https://www.google.com'] },
  },
],
```

Nella pagina l'`<iframe>` compare solo con `hasConsent('marketing')`, come nel punto 3 qui sopra, con un link alla mappa per chi rifiuta. Se serve una mappa interattiva con la grafica del sito, usa MapLibre, con il suo file worker copiato nel sito e il dominio delle mappe in `connect-src`. Se basta mostrare dove siete, un link apre la mappa del telefono senza cookie né consenso.

### Un dominio su cui pubblica chiunque

Alcuni domini, anche scritti per intero, valgono come un jolly: chiunque può pubblicarci un file, e da lì caricare codice in una pagina del sito. `yarn lint` e il build li rifiutano dove si esegue codice (`script-src` e le sue varianti, `worker-src`, e `default-src` se manca `script-src`):

- CDN di pacchetti npm e di repository: `cdn.jsdelivr.net`, `unpkg.com`, `cdnjs.cloudflare.com`, `esm.sh`…
- file grezzi dei repository: `raw.githubusercontent.com`, `gitlab.com`;
- pagine ospitate gratis: `*.github.io`, `*.pages.dev`, `*.workers.dev`, `*.vercel.app`, `*.netlify.app`…
- archivi condivisi: `*.r2.dev`, `storage.googleapis.com`, `*.s3.amazonaws.com`…

L'elenco completo, con il motivo di ogni voce, è in `modules/site/shared-domains.ts`. È corto: **che un dominio passi non vuol dire che sia sicuro**. Prima di aggiungerne uno chiediti se può scriverci solo il fornitore del servizio.

Non c'è un'eccezione da accendere: servi il file dal tuo sito, dove vale `'self'`. Quasi sempre è un pacchetto npm da aggiungere con `yarn add` e importare nel componente; un file che non è su npm va in `public/`, con la versione nel nome e la licenza che lo permette. Così non cambia senza che tu lo sappia, e il browser non dice a un altro server chi visita il sito. Per immagini, font e stili quei domini restano ammessi, ma vale lo stesso consiglio.

## La tabella della cookie policy

Nella pagina della cookie policy la tabella si genera dal registro, così non resta indietro quando un cookie si aggiunge o cambia durata. I dati arrivano da `#site-public`, lo stesso modulo che usa il banner; i testi delle intestazioni vanno in `i18n/locales/*/project.json`, come ogni altro testo:

```vue
<script setup lang="ts">
import { cookies } from '#site-public'
import { CONSENT_COOKIE_NAME } from '#shared/site/cookies'
import type { LocaleCode } from '#shared/site/locales'

const { t, locale } = useI18n()
const { isNeeded } = useConsent()
const lang = computed(() => locale.value as LocaleCode)
// Il cookie del consenso esiste solo se il sito mostra il banner
const listed = cookies.filter(({ name }) => name !== CONSENT_COOKIE_NAME || isNeeded)
const technical = listed.filter(({ category }) => category === 'necessary')
const withConsent = listed.filter(({ category }) => category !== 'necessary')
</script>

<template>
  <h2>{{ t('cookiePolicy.technical') }}</h2>
  <table>
    <thead>
      <tr>
        <th scope="col">{{ t('cookiePolicy.name') }}</th>
        <th scope="col">{{ t('cookiePolicy.provider') }}</th>
        <th scope="col">{{ t('cookiePolicy.purpose') }}</th>
        <th scope="col">{{ t('cookiePolicy.duration') }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="cookie in technical" :key="cookie.name">
        <th scope="row">
          <code>{{ cookie.name }}</code>
        </th>
        <td>{{ cookie.provider }}</td>
        <td>{{ cookie.purpose[lang] }}</td>
        <td>{{ cookie.duration[lang] }}</td>
      </tr>
    </tbody>
  </table>
  <!-- Per `withConsent` una seconda tabella uguale, con in più `cookie.providerLocation` -->
</template>
```

Le frasi intorno alla tabella vengono da [`docs/legal-templates/`](legal-templates/README.md): le sezioni sui cookie con consenso si mostrano solo se `withConsent` non è vuoto.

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
