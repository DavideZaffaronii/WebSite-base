/**
 * Valori di esempio del template da cui nasce il progetto. Ogni progetto li eredita, e se li tiene
 * condivide qualcosa con gli altri nati dallo stesso template: con lo stesso `namespace_id` i contatori
 * delle raffiche, con lo stesso bucket le immagini, con lo stesso database i dati.
 *
 * Lo compila solo un template. Finché il progetto si chiama `workerName` i valori sono ammessi; quando
 * cambia nome, `yarn lint` e `yarn build` li rifiutano in produzione e in anteprima. Un progetto nato da un
 * template lascia questo file com'è. I valori della base sono già rifiutati ovunque, anche in un template,
 * e qui non si ripetono: nomi dei Worker (`web-base…`), bucket (`web-base-media…`) e `namespace_id`
 * (1000–1002). Non il dominio di esempio, che un template può tenere e, se vuole, elencare (`pattern`).
 * Spiegazione: docs/BASE-COMUNE.md, "Un template e i progetti che ne nascono".
 *
 * Esempio, con i nomi dei campi di wrangler.jsonc:
 *   export const templates = defineTemplates([
 *     {
 *       workerName: 'mio-template',
 *       examples: {
 *         namespace_id: ['<numero locale>', '<numero di produzione>', '<numero di anteprima>'],
 *         bucket_name: ['mio-template-media', 'mio-template-media-preview'],
 *         database_id: ['<id di esempio>'],
 *       },
 *       // Facoltativo: cosa fare con un valore rimasto, per i campi che la base non conosce. Chiude il
 *       // messaggio di `yarn lint` e `yarn build`; senza, rimanda a "Passi del progetto" di docs/DEPLOY.md
 *       hints: {
 *         database_id: 'crea il database e scrivi qui il suo id (docs/DEPLOY.md, "Database")',
 *       },
 *     },
 *   ])
 */
import { defineTemplates } from '../shared/site/template-schema.ts'

export const templates = defineTemplates([
  {
    workerName: 'website-base',
    examples: {
      // `yarn build` ferma un `workerName` rimasto quello del template, ma i nomi scritti in
      // wrangler.jsonc con site/site.ts li confronta solo `yarn lint`. Elencati qui fermano anche il
      // build, quindi `yarn deploy`: con uno di questi sostituirebbe un altro sito
      name: ['website-base-local', 'website-base', 'website-base-preview'],
      pattern: ['www.azienda.example'],
      namespace_id: ['349649087', '263415783', '839679719'],
      bucket_name: ['website-base-media-local', 'website-base-media', 'website-base-media-preview'],
    },
    hints: {
      // Senza, il messaggio rimanda a "Passi del progetto" di docs/DEPLOY.md, che qui parla d'altro
      pattern:
        'scrivi il dominio del sito, lo stesso di `domain` in site/site.ts (docs/NUOVO-SITO.md, passo 2)',
    },
  },
])
