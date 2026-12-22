/**
 * Agganci dei test e2e: orologio spostato in avanti, guasti simulati e limiti di tempo più lunghi,
 * chiesti con un'intestazione.
 * Valgono solo con TEST_HOOKS=true, che fuori dallo sviluppo locale rende invalida l'intera
 * configurazione (server/utils/env.ts): in produzione queste intestazioni non hanno effetto.
 */
import type { RuntimeEnv } from '../env'

export const CLOCK_HEADER = 'x-test-clock-offset'
export const FAULT_HEADER = 'x-test-fault'
export const TIME_LIMIT_HEADER = 'x-test-time-limit-factor'

export type SimulatedFault = 'quota-store' | 'quota-timeout'

export interface RequestHooks {
  now: () => number
  fault: SimulatedFault | null
  /**
   * Moltiplica i limiti di tempo verso archivio delle quote, DNS e provider email. Sono pensati per la
   * rete di Cloudflare: su un computer lento il Worker locale resta senza CPU e li supera da solo,
   * cioè risponde 503 o salta il controllo DNS senza che nulla sia guasto
   */
  timeLimitFactor: number
}

const FAULTS: SimulatedFault[] = ['quota-store', 'quota-timeout']

/**
 * Oltre, l'intestazione non vale. Così, anche con i limiti più lunghi ammessi in site/limits.ts,
 * quello dell'archivio delle quote resta sotto i 60 secondi del guasto simulato `quota-timeout`
 * (altrimenti il guasto non finirebbe più in 503) e nessun timer supera il massimo di 2^31 ms,
 * oltre il quale scatterebbe subito
 */
const MAX_TIME_LIMIT_FACTOR = 10

export function readTestHooks(
  env: Pick<RuntimeEnv, 'APP_ENV' | 'TEST_HOOKS'>,
  headers: Headers,
): RequestHooks {
  if (env.APP_ENV !== 'development' || env.TEST_HOOKS !== 'true') {
    return { now: () => Date.now(), fault: null, timeLimitFactor: 1 }
  }
  const offset = Number(headers.get(CLOCK_HEADER) ?? 0) || 0
  const fault = FAULTS.find((name) => name === headers.get(FAULT_HEADER)) ?? null
  const factor = Number(headers.get(TIME_LIMIT_HEADER))
  // Solo per allungarli, e non troppo: un valore assente o non valido lascia i limiti veri
  const timeLimitFactor = factor > 1 && factor <= MAX_TIME_LIMIT_FACTOR ? factor : 1
  return { now: () => Date.now() + offset, fault, timeLimitFactor }
}
