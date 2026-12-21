/**
 * Agganci dei test e2e: orologio spostato in avanti e guasti simulati, chiesti con un'intestazione.
 * Valgono solo con TEST_HOOKS=true, che fuori dallo sviluppo locale rende invalida l'intera
 * configurazione (server/utils/env.ts): in produzione queste intestazioni non hanno effetto.
 */
import type { RuntimeEnv } from '../env'

export const CLOCK_HEADER = 'x-test-clock-offset'
export const FAULT_HEADER = 'x-test-fault'

export type SimulatedFault = 'quota-store' | 'quota-timeout'

export interface RequestHooks {
  now: () => number
  fault: SimulatedFault | null
}

const FAULTS: SimulatedFault[] = ['quota-store', 'quota-timeout']

export function readTestHooks(
  env: Pick<RuntimeEnv, 'APP_ENV' | 'TEST_HOOKS'>,
  headers: Headers,
): RequestHooks {
  if (env.APP_ENV !== 'development' || env.TEST_HOOKS !== 'true') {
    return { now: () => Date.now(), fault: null }
  }
  const offset = Number(headers.get(CLOCK_HEADER) ?? 0) || 0
  const fault = FAULTS.find((name) => name === headers.get(FAULT_HEADER)) ?? null
  return { now: () => Date.now() + offset, fault }
}
