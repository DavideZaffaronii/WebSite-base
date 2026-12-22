/**
 * Variabili d'ambiente e segreti aggiunti dal progetto, oltre a quelli della base
 * (server/utils/env.ts). Vengono controllati all'avvio insieme agli altri: se uno manca, nel log
 * compare il suo nome, mai il valore.
 *
 * Esempio:
 *   import { z } from 'zod'
 *
 *   export const projectEnv = {
 *     BETTER_AUTH_SECRET: z.string().min(32),
 *   }
 *
 * Ogni nuovo segreto va aggiunto anche in .dev.vars.example, in `secrets.required` di
 * wrangler.jsonc, con un valore finto in test/fixtures/project-env.ts e in docs/SEGRETI.md, dove
 * sono spiegati tutti i passi ("Aggiungere un segreto").
 */
export const projectEnv = {}

/**
 * Variabili NON segrete di wrangler.jsonc il cui nome sembra quello di un segreto (contiene KEY,
 * TOKEN…): senza questa dichiarazione `yarn lint` le rifiuta. Mai un segreto vero.
 *
 * Esempio, l'identificativo pubblico di una chiave: ['APPLE_KEY_ID']
 */
export const publicVars: string[] = []
