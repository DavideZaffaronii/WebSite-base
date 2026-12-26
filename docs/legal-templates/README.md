# Template legali

Bozze in italiano e inglese delle pagine legali. La base non crea le pagine: si costruiscono in ogni progetto, con la sua grafica, partendo da questi testi.

> **Sono bozze, non testi pronti.** Descrivono ciò che fa la base tecnica; tutto il resto dipende dall'attività del titolare. Vanno verificate da un **legale o da un DPO** prima della pubblicazione.

| Template           | Pagina in `site/site.ts` | Contenuto                                                             |
| ------------------ | ------------------------ | --------------------------------------------------------------------- |
| `privacy/`         | `privacy`                | Informativa privacy, **un file per sezione**                          |
| `cookie-policy.md` | `cookie`                 | Cookie usati e consenso. I cookie del progetto stanno in file a parte |
| `legal-notice.md`  | `legalNotice`            | Note legali                                                           |
| `accessibility.md` | `accessibility`          | Accessibilità del sito                                                |

I file hanno lo stesso nome nelle due lingue: un test controlla che non ne manchi nessuno e che i segnaposto coincidano.

## Segnaposto

- `{{campo}}`: dato di `site/company.ts` con quel nome, es. `{{ragioneSociale}}` o `{{sedeLegale.via}}`. Con il prefisso `site.` viene da `site/site.ts`, es. `{{site.domain}}`. Nella pagina non si ricopia il valore: si legge con `useCompany()` e `useSite()`, così resta aggiornato.
- `[DA COMPLETARE: …]`: decisione del titolare.
- `[DA VERIFICARE: …]`: fatto da ricontrollare al momento della pubblicazione.
- `<!-- NOTA: … -->`: istruzione per chi compila, da togliere.

Nessuno di questi deve restare nel sito pubblicato. Per `[DA COMPLETARE` e `[DA VERIFICARE` lo controlla `yarn build`: li cerca in ciò che ha appena costruito, nelle pagine statiche come nel pacchetto del Worker, e se ne trova uno si ferma, lo elenca con il file in cui sta e cancella il risultato. Con `ALLOW_EXAMPLE_DATA=true`, che serve solo a provare il template, avvisa soltanto. I modelli in questa cartella non c'entrano: non vengono pubblicati. Gli altri due segnaposto non li controlla nessuno: un `{{campo}}` rimasto in una pagina dà un errore o un vuoto al posto del dato, una `NOTA` rimasta in un testo resta visibile a chi legge il codice della pagina.

## Creare una pagina

1. Crea la pagina, es. `app/pages/privacy.vue`, con i percorsi dichiarati in `legalPages`:

   ```ts
   definePageMeta({ i18n: { paths: { it: '/privacy', en: '/privacy' } } })
   ```

   Il build resta bloccato finché tutte le pagine dichiarate non esistono, in tutte le lingue attive.

2. Unisci le sezioni in ordine di numero e adattale: togli ciò che il sito non fa, aggiungi ciò che fa in più.
3. Metti il testo nelle due lingue. Per testi così lunghi è più comodo un componente per lingua che un file di traduzioni.
4. Quando il contenuto cambia in modo sostanziale, aggiorna la data e aumenta `policyVersion` in `site/site.ts`.

## Aggiungere una sezione alla privacy

Crea un **file nuovo** in `it/privacy/` e in `en/privacy/`, con lo stesso nome e un numero che lo metta al posto giusto (es. `45-account.md` tra protezione dagli abusi e cookie). Non serve toccare gli altri file, così gli aggiornamenti della base si uniscono senza conflitti. Se la sezione aggiunge un fornitore, crea anche un file accanto a `60-recipients.md` (es. `62-recipients-login.md`).

## Aggiungere cookie alla cookie policy

Stesso meccanismo: un **file nuovo** in `it/cookie-policy/` e in `en/cookie-policy/` (la cartella nella base non c'è: si crea con il primo file), con lo stesso nome. Il numero dice in quale sezione di `cookie-policy.md` va: `10-…` per i cookie tecnici, es. `10-login.md`, `20-…` per quelli che richiedono il consenso. Dentro, una tabella con le stesse colonne della sezione e, se serve, una frase di spiegazione. Il registro di partenza resta `site/cookies.ts` ([COOKIE.md](../COOKIE.md)).

## Aggiungere un template

- **Un'altra pagina del sito** (es. i termini di servizio): un file nuovo in `it/` e in `en/`, es. `terms.md`, con i segnaposto spiegati sopra. La pagina si dichiara in `legalPages` di `site/site.ts`.
- **Un documento interno**, che non si pubblica (es. il registro dei trattamenti): in `internal/`, solo in italiano. I controlli sulle due lingue lì non valgono.

In entrambi i casi aggiungi una riga qui sotto.

## Template del progetto

Nella base non ce ne sono. Le repo derivate elencano qui i propri, con le stesse colonne della prima tabella.
