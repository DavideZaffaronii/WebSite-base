/**
 * Aggiunte del progetto a `yarn preview`: variabili del Worker che dipendono dall'indirizzo locale.
 * Spiegazione e tipi: scripts/lib/preview.ts. Nella base è vuoto.
 *
 * Esempio:
 *   export const previewSetup = definePreviewSetup({ vars: ({ url }) => ({ PUBLIC_APP_URL: url }) })
 */
import { definePreviewSetup } from './lib/preview.ts'

export const previewSetup = definePreviewSetup({})
