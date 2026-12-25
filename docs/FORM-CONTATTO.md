# Form di contatto

La base contiene tutta la logica: controllo dei campi, protezione dallo spam, invio dell'email. In ogni progetto si costruisce **solo la grafica**.

| Parte                                       | File                                  |
| ------------------------------------------- | ------------------------------------- |
| Logica nel browser                          | `app/composables/useContactForm.ts`   |
| Verifica anti-bot invisibile                | `app/composables/useAltcha.ts`        |
| Messaggi d'errore, per ogni form            | `app/composables/useFormError.ts`     |
| Campi e regole, uguali per browser e server | `shared/schemas/contact.ts`           |
| Endpoint                                    | `server/api/contact.post.ts`          |
| Email al titolare e risposta automatica     | `server/emails/contact-*.ts`          |
| Testi                                       | `i18n/locales/*/base.json`, `contact` |
| Esempio completo, senza stile               | `app/pages/contact.vue`               |

## Cosa succede quando qualcuno scrive

1. Entrando nel form, il browser chiede una verifica anti-bot e la risolve in sottofondo, senza cookie né servizi esterni.
2. All'invio i campi vengono controllati; gli errori compaiono accanto a ciascuno.
3. Il server ripete tutti i controlli ([ANTI-ABUSO.md](ANTI-ABUSO.md)) e invia l'email al titolare **prima** di rispondere.
4. Chi scrive vede "inviato" solo se il servizio email ha accettato il messaggio. Altrimenti vede un errore con email e telefono.

Il messaggio **non viene salvato** da nessuna parte: esiste solo nella casella del titolare. Per questo l'invio si attende, invece di farlo in sottofondo.

**JavaScript è obbligatorio**: la verifica anti-bot non può funzionare senza. Chi lo ha disattivato vede un avviso con email e telefono.

## Costruire la grafica

Parti da `app/pages/contact.vue` e cambia aspetto e disposizione; i collegamenti con la logica restano questi:

```vue
<script setup lang="ts">
const {
  formId, // id del <form>
  values, // name, email, phone, message, marketing: per v-model
  honeypot, // campo trappola
  status, // 'idle' | 'sending' | 'success' | 'error'
  errors, // messaggi tradotti, uno per campo
  errorMessage, // messaggio tradotto per tutto il form
  maxLengths, // lunghezze massime dei campi
  isReady, // falso finché JavaScript non è attivo
  prepare, // da chiamare su @focusin
  submit, // controlla e invia; restituisce true se è andata bene
} = useContactForm()
</script>
```

Cosa non deve mancare:

- **`:id="formId"`, `@focusin="prepare"`, `@submit.prevent`** sul `<form>`, con `method="post"`, `novalidate` e nessun `action`. Attributo `name` di ogni campo uguale al nome in `values`: serve a conservare ciò che viene scritto prima che la pagina sia pronta.
- **Campo trappola** collegato a `honeypot`: fuori dallo schermo, `tabindex="-1"`, `autocomplete="off"`, dentro un elemento `aria-hidden="true"`. Il nome (`referral`) non deve somigliare a un dato che il browser compila da solo, altrimenti si perderebbero messaggi veri. Non usare `display: none`, che molti bot riconoscono.
- **Pulsante disattivato finché `isReady` è falso**. Durante l'invio basta `aria-disabled`.
- **Etichette vere** (`<label for>`), non solo `placeholder`; `type`, `inputmode` e `autocomplete` come nell'esempio ([MOBILE.md](MOBILE.md)).
- **Errori** collegati al campo con `aria-describedby` e `aria-invalid`; se ci sono campi sbagliati il focus va sul primo.
- **Invio in corso ed esito** in un elemento con `aria-live="polite"` sempre presente nella pagina, anche vuoto. Se dopo l'invio il form scompare, sposta il focus sul messaggio.
- **Avviso `<noscript>`** con email e telefono, prima del form.
- **Informativa breve** con il link alla privacy: `useLegalLink('privacy')`.

La logica non va copiata né riscritta. Se manca qualcosa a `useContactForm()`, la modifica va fatta nella base. I test in `test/e2e/contact.spec.ts` devono continuare a passare: se cambi i testi, aggiorna solo quelli.

## Impostazioni

In `site/site.ts`, blocco `email`:

- `sender`: mittente fisso, su un sottodominio dedicato (es. `noreply@mail.azienda.it`). Mai l'indirizzo di chi scrive: finirebbe nello spam.
- `contactRecipient`: chi riceve i messaggi; `null` usa l'email di `site/company.ts`.
- `autoReply`: risposta automatica a chi scrive, **spenta**. Leggi prima [i rischi](ANTI-ABUSO.md#risposta-automatica).

Lunghezze, numero di link e tempi sono in `site/limits.ts`.

## Aggiungere un campo

I campi della base sono quelli comuni a quasi tutti i siti. Prima di aggiungerne uno chiediti se serve davvero: per il GDPR si raccolgono solo i dati **necessari** a rispondere.

1. `shared/schemas/contact.ts`: campo e regole, con `line()` per un testo su una riga (rifiuta gli a capo, che servono ad attaccare le email).
2. `app/composables/useContactForm.ts`: valore iniziale in `emptyValues()` e lunghezza in `maxLengths`.
3. `i18n/locales/{it,en}/`: etichetta ed eventuali nuovi messaggi d'errore.
4. `server/emails/contact-notification.ts`: una riga in entrambe le lingue.
5. La pagina, con etichetta ed errore.
6. **Informativa privacy**: aggiungi il dato alla sezione sul form di contatto. Dati sensibili (salute, opinioni…) richiedono regole diverse: chiedi a un consulente.
7. Test in `test/unit/contact/`.

I file dei punti 1, 2 e 4 appartengono alla base: in una derivata la modifica va segnalata. Se il campo serve a tutti, va aggiunto qui.

## Un altro form

Un form del progetto (accesso, registrazione, newsletter) ha la sua logica, ma non deve riscrivere come si passa da una richiesta fallita al messaggio per chi legge: rete assente, limite superato con l'attesa in minuti o in ore, servizio non disponibile, dati rifiutati.

```ts
const { prepare, getProof, reset } = useAltcha('register')
const { formError, errorMessage } = useFormError('register.errors')

async function submit() {
  formError.value = null
  try {
    const proof = await getProof()
    await $fetch('/api/register', {
      method: 'POST',
      body: { ...proof, email: email.value },
      retry: 0,
    })
  } catch (error) {
    formError.value = toFormError(error)
  } finally {
    reset()
  }
}
```

`errorMessage` va mostrato in un elemento con `aria-live="polite"`. Per i campi sbagliati trovati prima di inviare: `formError.value = { type: 'summary', count: 2 }`.

I testi della base parlano di un messaggio da inviare. Per averne altri scrivi in `project.json` un gruppo con le stesse chiavi di `contact.errors` (`invalid`, `unavailable`, `network`, `summary`, `rateLimited.minutes`, `rateLimited.hours`) e passane il nome a `useFormError()`: quelle che mancano si prendono dalla base.

**Errori che conosce solo il tuo form** (password sbagliata, indirizzo già registrato): dichiara i loro nomi quando chiami `useFormError()`, e scrivi i testi nello stesso gruppo.

```ts
const { formError, errorMessage } = useFormError<'wrongPassword' | 'attemptsLeft'>('login.errors')

formError.value = { type: 'wrongPassword' } // testo: login.errors.wrongPassword
formError.value = { type: 'attemptsLeft', count: 2 } // "Resta {count} tentativo. | Restano {count} tentativi."
```

Per questi nomi la base non ha un testo di riserva: se manca, al posto del messaggio compare il nome della chiave. `yarn test` controlla che ogni lingua abbia le stesse chiavi, non che ci sia quella che usi. Un nome non dichiarato è un errore di tipo, e senza nomi `useFormError()` accetta solo gli errori della base, come fa il form contatti.

## Requisiti legali

- **Nessuna casella "accetto la privacy" obbligatoria.** I dati servono a rispondere a una richiesta della persona: la base giuridica è l'art. 6.1.b del GDPR, non il consenso. Basta un'informativa breve con il link a quella completa. Una casella obbligatoria sarebbe un consenso inutile e non libero.
- **Marketing**: casella separata, facoltativa e **mai preselezionata**. La scelta arriva nell'email di notifica con data e versione dell'informativa: conservarla è la prova del consenso. Senza quella spunta non si possono inviare comunicazioni commerciali.
- **Conservazione**: i messaggi restano nella casella del titolare. Va deciso per quanto tempo, scritto nell'informativa e rispettato.
- **Brevo** tratta i dati per conto del titolare: va nominato nell'informativa e accettato come responsabile.

## Configurare Brevo

Serve solo per il sito pubblicato (produzione e, se la usi, anteprima), non in locale. Il piano gratuito permette 300 email al giorno; i dati sono trattati nella UE.

### 1. Account

Registrati su [brevo.com](https://www.brevo.com) con un'email del titolare e attiva la verifica in due passaggi. Brevo può chiedere qualche dato prima di abilitare gli invii.

### 2. Dominio del mittente

Usa un **sottodominio dedicato**, es. `mail.azienda.it`: se la sua reputazione si rovina, la posta normale dell'azienda non ne risente.

1. Brevo → Settings → **Senders, Domains & Dedicated IPs** → **Domains** → **Add a domain** → `mail.azienda.it`.
2. Brevo mostra alcuni record DNS. Copiali **esattamente** in Cloudflare → DNS → Records, con proxy disattivato (nuvola grigia). Di solito sono:
   - un `TXT` che inizia con `brevo-code:`, per dimostrare che il dominio è tuo;
   - uno o due record **DKIM** (`TXT` o `CNAME` con `_domainkey` nel nome), che firmano le email;
   - un `TXT` **DMARC** su `_dmarc`.
3. Torna su Brevo → **Authenticate**. Può servire qualche minuto.
4. Nella scheda **Senders** aggiungi il mittente, uguale a `email.sender` in `site/site.ts`.

A cosa servono:

- **DKIM**: la firma che dimostra che l'email è autentica. È il controllo principale.
- **SPF**: l'elenco dei server autorizzati. Se Brevo indica un record `TXT` che inizia con `v=spf1`, aggiungilo. Per ogni nome ne può esistere **uno solo**: se c'è già, si unisce il contenuto.
- **DMARC**: cosa fare con le email che non superano i controlli. Anche questo è uno solo per nome. Si parte in osservazione e si stringe dopo:

  ```text
  _dmarc.mail    TXT    v=DMARC1; p=none; rua=mailto:dmarc@azienda.it
  ```

  Dopo 2–4 settimane senza problemi nei report, passa a `p=quarantine`.

### 3. Chiave API

1. Brevo → Settings → **SMTP & API** → **API keys** → **Generate a new API key**. Nome riconoscibile, es. `sito-azienda-produzione`.
2. **Access: Restricted**. Imposta le email transazionali (_Transactional email_) su **Read/write** e tutto il resto su **None**.
3. Brevo mostra la chiave **una sola volta**. Inseriscila subito, senza passare dalla chat:

   ```sh
   npx wrangler secret put BREVO_API_KEY --env production
   ```

> **Limite da conoscere.** Dalla documentazione non risulta un permesso di **solo invio**: _Read/write_ permette anche di leggere log e modelli delle email transazionali. Non è documentato quale permesso esatto richieda l'invio: `[DA VERIFICARE]` con l'[invio di prova](DEPLOY.md#9-invio-di-prova). Se risponde `403`, la chiave non basta.

### 4. Blocco degli indirizzi IP

Brevo → il tuo nome → **Security** → **Authorized IPs**: **Block unknown IP addresses** deve restare **disattivato**. I Worker non hanno un indirizzo IP fisso, quindi le email verrebbero rifiutate.

### 5. Documenti

Accetta il contratto di trattamento dei dati (DPA) di Brevo e conservane una copia.

### Tenere d'occhio la reputazione

Brevo → **Transactional** → **Statistics** e **Logs**:

- **hard bounce** (indirizzo inesistente): sotto il 2%. Un aumento improvviso di solito significa che qualcuno usa il form con indirizzi inventati;
- **spam / complaints**: sotto lo 0,1%. Oltre, spegni la risposta automatica e guarda i log;
- **blocked**: indirizzi a cui Brevo non invia più.

Cosa fare in caso di attacco: [ANTI-ABUSO.md](ANTI-ABUSO.md#durante-un-attacco).
