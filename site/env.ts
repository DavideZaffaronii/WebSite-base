/**
 * Variabili d'ambiente e segreti aggiunti dal progetto, oltre a quelli della base
 * (server/utils/env.ts). Vengono controllati all'avvio insieme agli altri: se uno manca, nel log
 * compare il suo nome, mai il valore.
 *
 * Esempio:
 *   export const projectEnvSchema = z.object({
 *     BETTER_AUTH_SECRET: z.string().min(32),
 *   })
 *
 * Ogni nuovo segreto va aggiunto anche in .dev.vars.example, in `secrets.required` di
 * wrangler.jsonc e in docs/SEGRETI.md.
 */
import { z } from 'zod'

export const projectEnvSchema = z.object({})
