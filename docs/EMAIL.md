# Email

I Worker non hanno SMTP: le email partono con una richiesta HTTP. Il provider si sceglie con la variabile `EMAIL_PROVIDER`, senza toccare il codice.

| Provider  | Quando                 | Cosa fa                                           |
| --------- | ---------------------- | ------------------------------------------------- |
| `mailpit` | Sviluppo (default)     | Le email finiscono in una casella di prova locale |
| `console` | Sviluppo               | Scrive l'email nel terminale                      |
| `brevo`   | Produzione e anteprima | Invio vero. Fuori dal locale è l'unico ammesso    |

## Vedere le email in sviluppo

```sh
mailpit    # in un terminale a parte
```

Le email si leggono su <http://localhost:8025>. Nulla esce dal computer. Alla chiusura di Mailpit i messaggi spariscono.

Senza Mailpit: `EMAIL_PROVIDER=console yarn dev`.

## Aggiungere un'email

**1. Template**, un file in `server/emails/`. Le due lingue sono obbligatorie. Si descrive il contenuto a blocchi: HTML e versione testuale nascono da lì, e ciò che ha scritto una persona resta sempre testo.

```ts
import { defineEmailTemplate } from '../utils/email/template'

export const welcomeEmail = defineEmailTemplate<{ url: string }>({
  it: ({ url }) => ({
    subject: 'Conferma il tuo indirizzo',
    blocks: [
      { type: 'paragraph', text: 'Premi il link per confermare. Vale 24 ore.' },
      { type: 'link', label: 'Conferma', url },
    ],
  }),
  en: ({ url }) => ({
    subject: 'Confirm your address',
    blocks: [
      { type: 'paragraph', text: 'Follow the link to confirm. It is valid for 24 hours.' },
      { type: 'link', label: 'Confirm', url },
    ],
  }),
})
```

Blocchi disponibili: `paragraph`, `details` (coppie etichetta e valore), `quote` (testo di una persona, con gli a capo), `link`.

**2. Invio**, da un endpoint protetto ([ANTI-ABUSO.md](ANTI-ABUSO.md)):

```ts
await sendEmail(context, 'notification', { to, tag: 'welcome', ...welcomeEmail(locale, { url }) })
```

| Funzione                                                  | Quando                                                                                                                     |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `sendEmail`                                               | Attende l'esito prima di rispondere. Per email che non si possono perdere in silenzio                                      |
| `sendEmailInBackground(context, classe, email, canSend?)` | Parte dopo la risposta. Quando il tempo di risposta rivelerebbe qualcosa (es. se un account esiste) o l'email è secondaria |

La classe (`security`, `notification`, `autoReply` o una nuova) decide fino a che punto del tetto giornaliero può arrivare: `email.ceilings` in `site/limits.ts`.

**3. Test** in `test/unit/email/`.

### Regole

- **Oggetto fisso**, mai composto con testo scritto da chi usa il sito.
- **Mittente fisso** in `site/site.ts`. L'indirizzo di chi scrive va solo in `replyTo`.
- **Link** costruiti da `site.domain`, mai dalle intestazioni della richiesta.
- Niente immagini esterne o tracciamento delle aperture. In Brevo lascialo spento: richiederebbe un'informativa diversa.
- Nei log solo il tipo di errore (`http_401`, `timeout`…), mai indirizzi o contenuto.

## Cambiare provider

1. In `server/utils/email/transports.ts` scrivi una funzione che restituisce un `EmailTransport`, sul modello di `brevoTransport`: riceve messaggio, mittente e segnale di timeout, e lancia `EmailError` se il provider rifiuta. Invia sempre JSON strutturato, mai testo concatenato.
2. Aggiungila in `selectTransport` e il nome in `EMAIL_PROVIDER` (`server/utils/env.ts`), con la sua chiave obbligatoria solo quando serve. Nello stesso file la regola `EMAIL_PROVIDER !== 'brevo'` ammette **solo Brevo** fuori dallo sviluppo: va estesa al nuovo provider, altrimenti in produzione ogni endpoint risponde `503` (`config_error`).
3. `wrangler.jsonc`: `EMAIL_PROVIDER` e `secrets.required` negli ambienti pubblicati. `yarn lint` pretende `BREVO_API_KEY` solo con Brevo: aggiungi la chiave del nuovo provider all'elenco `expected` in `scripts/lib/wrangler-config.ts`.
4. Aggiorna [SEGRETI.md](SEGRETI.md), `dailyCap` in `site/limits.ts`, l'informativa privacy e i test.

Sono file della base: se il nuovo provider vale per tutti i progetti, la modifica si fa in `web-base`.

La configurazione di Brevo è in [FORM-CONTATTO.md](FORM-CONTATTO.md#configurare-brevo).
