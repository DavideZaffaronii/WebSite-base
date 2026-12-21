# Stato dei lavori

File temporaneo: viene cancellato con l'ultimo commit, prima del riepilogo finale.

## Fasi

- [x] 1. Setup, lint, test, hook
- [x] 2. `site/`, validazioni e blocchi del build
- [ ] 3. Worker, Durable Object, intestazioni e CSP
- [ ] 4. Immagini
- [ ] 5. Segreti e `setup:dev`
- [ ] 6. Consenso cookie
- [ ] 7. Modulo anti-abuso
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

## In sospeso

- Nulla.
