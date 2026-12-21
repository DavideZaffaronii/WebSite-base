# Stato dei lavori

File temporaneo: viene cancellato con l'ultimo commit, prima del riepilogo finale.

## Fasi

- [x] 1. Setup, lint, test, hook
- [x] 2. `site/`, validazioni e blocchi del build
- [x] 3. Worker, Durable Object, intestazioni e CSP
- [x] 4. Immagini
- [x] 5. Segreti e `setup:dev`
- [x] 6. Consenso cookie
- [x] 7. Modulo anti-abuso
- [ ] 8. Email e form di contatto
- [ ] 9. Test e2e completi
- [ ] 10. Documentazione e template legali
- [ ] 11. CI
- [ ] 12. Revisori, correzioni, verifica da installazione pulita

## Decisioni minori prese

- TypeScript 6.0.3 e non 7: `vue-tsc` e ESLint non supportano ancora la 7.
- Nessun pacchetto con script di installazione abilitati: tutti funzionano senza.
- `worker-src 'self'` senza `blob:` (ALTCHA `external` non lo richiede), più stretto del prompt.
- `'unsafe-inline'` solo in `style-src-attr`, per `v-show` e `:style` renderizzati dal server.
- `prettier` e ESLint convivono con una sola regola disattivata, senza `eslint-config-prettier`.
- `exports` di Wrangler al posto di `migrations`, come consiglia la documentazione attuale.
- Controllo del body in `server/worker-entry.ts`: Nitro legge tutto il contenuto prima di passarlo a h3.
- Log degli errori riscritto (`server/error-handler.ts`): quello di Nitro riporta query string e messaggio.
- `nuxt-security` non usato: gli hash richiedono poche righe e i valori restano solo in `site/security.ts`.
- Tipi `ProcessEnv` generati da Wrangler rimossi: i segreti si leggono solo dai binding.
- `yarn media:sync --seed`: riempie il bucket locale per i test senza toccare il manifest; se la sorgente manca usa un segnaposto, così la CI delle derivate non dipende da `media/`.
- `imageTransformations` in `site/site.ts` accende il provider `cloudflare` di @nuxt/image.
- Segreti letti solo dai binding del Worker (`server/utils/env.ts`), non da `runtimeConfig`: nomi identici ovunque e impossibile metterli in `public`.
- Fase 7 prima della 6: `POST /api/consent` usa il modulo anti-abuso.
- IP mancante: risposta `429`, invece di una chiave comune condivisa.
- Schemi Zod separati dalle costanti usate nel browser (`shared/site/cookies.ts`, `media.ts`): JavaScript iniziale da 131 a 106 KB compressi.
- Banner caricato dopo l'idratazione e solo se il registro ha cookie non tecnici.
- `browsing-topics` tolto da Permissions-Policy: Chrome non la riconosce più e scrive un avviso in console.

## In sospeso

- Fase 8: con `blockDisposable: true` verificare dimensione del Worker; con `false` elenco assente dal bundle (finché nessun endpoint usa `checkEmailDomain` la prova non dice nulla).
