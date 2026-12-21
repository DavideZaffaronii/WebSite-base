export const APP_ENVS = ['development', 'preview', 'production'] as const
export type AppEnv = (typeof APP_ENVS)[number]

/**
 * Ambiente in cui gira il Worker. Se la variabile manca o non è riconosciuta vale "production",
 * cioè le regole più severe: un errore di configurazione non può mai allentare i controlli.
 */
export function resolveAppEnv(value: unknown): AppEnv {
  return APP_ENVS.find((name) => name === value) ?? 'production'
}
