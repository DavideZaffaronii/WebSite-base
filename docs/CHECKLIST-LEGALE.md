# Checklist legale

Cosa deve comparire su un sito italiano e dove. È un promemoria per chi costruisce il sito, **non una consulenza**: prima di pubblicare va verificato da un legale o da un DPO, soprattutto le righe con `[DA VERIFICARE]`.

I dati vengono da `site/company.ts`, che controlla quelli obbligatori per ogni forma giuridica.

## Informazioni obbligatorie

| Informazione                                                           | Chi è obbligato                                                                                                                                                                | Dove va esposta                                                          | Riferimento                                             |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------- |
| Partita IVA                                                            | Chiunque abbia partita IVA e un sito legato all'attività                                                                                                                       | **Homepage** (di solito nel footer di ogni pagina)                       | Art. 35 DPR 633/1972                                    |
| Ragione sociale, sede legale, Registro delle imprese e numero REA      | Società                                                                                                                                                                        | Footer o note legali                                                     | Art. 2250 c.c.                                          |
| Capitale sociale versato                                               | Società di capitali (SRL, SRLS, SPA)                                                                                                                                           | Footer o note legali                                                     | Art. 2250 c.c.                                          |
| Stato di socio unico                                                   | SRL e SPA con un solo socio                                                                                                                                                    | Footer o note legali                                                     | Art. 2250 c.c.                                          |
| Stato di liquidazione                                                  | Società in liquidazione                                                                                                                                                        | Footer o note legali, accanto alla ragione sociale                       | Art. 2250 c.c.                                          |
| Nome, indirizzo, email e contatti rapidi; PEC                          | Chi offre servizi o informazioni online per attività economica                                                                                                                 | Contatti e note legali, raggiungibili facilmente                         | Art. 7 D.Lgs. 70/2003                                   |
| Albo professionale, titolo, numero di iscrizione, regole professionali | Professioni regolamentate                                                                                                                                                      | Note legali                                                              | Art. 7 D.Lgs. 70/2003                                   |
| Informativa privacy                                                    | Chi tratta dati personali: anche solo un form o i log del server                                                                                                               | Pagina dedicata, linkata da ogni pagina e da ogni form                   | Artt. 13–14 GDPR                                        |
| Cookie policy; banner se ci sono cookie non tecnici                    | Tutti i siti che usano cookie                                                                                                                                                  | Pagina dedicata, linkata da ogni pagina; banner al primo accesso         | Art. 122 Codice Privacy; Linee guida Garante 10/06/2021 |
| Contributi pubblici ricevuti                                           | Imprese, associazioni e fondazioni sopra la soglia di legge (10.000 € nell'anno), se non li riportano in nota integrativa `[DA VERIFICARE]`                                    | Pagina dedicata, entro il 30 giugno                                      | Art. 1, commi 125–129, L. 124/2017                      |
| Condizioni di vendita, prezzi, recesso, garanzia                       | **Solo e-commerce** verso consumatori                                                                                                                                          | Prima dell'ordine e in una pagina dedicata                               | Codice del Consumo (D.Lgs. 206/2005)                    |
| Accessibilità del servizio                                             | E-commerce e altri servizi ai consumatori elencati dalla norma, dal 28/06/2025. Escluse le microimprese che forniscono servizi (meno di 10 persone e fino a 2 milioni di euro) | Informazioni sull'accessibilità nella pagina dedicata o nelle condizioni | Direttiva UE 2019/882 (EAA), D.Lgs. 82/2022             |
| Dichiarazione di accessibilità sul modello AgID                        | Pubbliche amministrazioni e soggetti equiparati. Per i privati con fatturato medio oltre 500 milioni il regime è cambiato con il D.Lgs. 82/2022 `[DA VERIFICARE]`              | Link nel footer, modulo su form.agid.gov.it                              | L. 4/2004                                               |

Anche dove la legge non lo impone, un sito accessibile raggiunge più persone: la base parte già da HTML semantico e testi alternativi.

## Dove si trova ogni dato

| Dato                             | Campo in `site/company.ts`              |
| -------------------------------- | --------------------------------------- |
| Ragione sociale, forma giuridica | `ragioneSociale`, `formaGiuridica`      |
| Partita IVA, codice fiscale      | `partitaIva`, `codiceFiscale`           |
| Sedi                             | `sedeLegale`, `sedeOperativa`           |
| Registro delle imprese, REA      | `ufficioRegistroImprese`, `numeroREA`   |
| Capitale                         | `capitaleSociale`, `interamenteVersato` |
| Stato della società              | `socioUnico`, `inLiquidazione`          |
| Contatti                         | `pec`, `email`, `telefono`              |
| Albo                             | `alboProfessionale`                     |
| Titolare del trattamento, DPO    | `titolareTrattamento`, `dpo`            |
| Contributi pubblici              | `contributiPubblici`                    |

Le etichette tradotte sono già in `i18n/locales/*/base.json`, sotto `company`.

## Prima di andare online

**Dati e testi**

- [ ] `site/company.ts` con dati veri, confrontati con una visura camerale recente; `isExample: false`
- [ ] Partita IVA visibile in homepage
- [ ] Tutte le pagine di `legalPages` in `site/site.ts` (nella base privacy, cookie policy, note legali e accessibilità) pubblicate **in italiano e in inglese**, senza `{{…}}`, `[DA COMPLETARE]` o `[DA VERIFICARE]` rimasti
- [ ] Testi letti da un legale o da un DPO
- [ ] Tempi di conservazione decisi dal titolare e davvero applicati, anche nella casella email

**Fornitori**

- [ ] Contratti di trattamento dei dati (art. 28 GDPR) accettati e archiviati: Cloudflare, Brevo, eventuali altri
- [ ] Trasferimenti extra UE: stato del Data Privacy Framework e della causa C-703/25 P ricontrollato
- [ ] Registro dei trattamenti del titolare aggiornato (art. 30 GDPR)

**Cookie**

- [ ] `site/cookies.ts` coincide con i cookie visibili nel browser (Strumenti per sviluppatori → Application → Cookies)
- [ ] Nessuna richiesta verso altri domini prima del consenso (scheda Network, finestra anonima)
- [ ] Se c'è il banner: "Rifiuta" evidente quanto "Accetta", e un link in ogni pagina per cambiare scelta

**Form**

- [ ] Informativa breve e link alla privacy sotto ogni form; nessuna casella privacy obbligatoria
- [ ] Casella marketing separata e non preselezionata
- [ ] [Invio di prova](DEPLOY.md#9-invio-di-prova) riuscito

**Immagini e contenuti**

- [ ] Diritti su foto, testi, font e icone; liberatorie per le persone riconoscibili
- [ ] Testi alternativi in entrambe le lingue

**Accessibilità**

- [ ] Sito usabile con la sola tastiera e con lo zoom al 200%
- [ ] Lighthouse, accessibilità almeno 95 ([MOBILE.md](MOBILE.md#obiettivi))

**Dopo la pubblicazione**

- [ ] Promemoria annuale: ricontrollare dati aziendali, contributi pubblici, informative e fornitori

## Righe del progetto

Nella base non ce ne sono. Le repo derivate aggiungono qui le proprie, con le stesse colonne della prima tabella.
