/** Variabili e segreti che il progetto dichiara in site/env.ts: controlli comuni a lint, test ed e2e. */
import type { z } from 'zod'

/** Forma di `projectEnv` in site/env.ts */
export type ProjectEnv = Readonly<Record<string, z.ZodType>>
type Values = Readonly<Record<string, unknown>>

/** Nomi il cui valore manca o non rispetta lo schema. Mai i valori. */
export const invalidProjectVars = (projectEnv: ProjectEnv, values: Values): string[] =>
  Object.entries(projectEnv)
    .filter(([name, schema]) => !schema.safeParse(values[name]).success)
    .map(([name]) => name)

/** Nomi senza i quali il Worker non funziona: lo schema non ammette che manchino. */
export const requiredProjectVars = (projectEnv: ProjectEnv): string[] =>
  invalidProjectVars(projectEnv, {})

/**
 * Variabili che `wrangler dev` passa al Worker. Da `.dev.vars` prende solo quelle dichiarate in
 * wrangler.jsonc (`vars` o `secrets.required`) e ignora le altre; quelle da riga di comando vincono.
 */
export function loadedVars(
  config: { vars: Values; secrets?: { required?: string[] } },
  devVars: Values,
  commandLine: Values,
): Values {
  const declared = [...Object.keys(config.vars), ...(config.secrets?.required ?? [])]
  const fromFile = Object.entries(devVars).filter(([name]) => declared.includes(name))
  return { ...config.vars, ...Object.fromEntries(fromFile), ...commandLine }
}
