/**
 * Quote in memoria per `yarn dev`, dove il binding `LIMITER` c'è ma ogni chiamata fallisce: la classe la
 * esporta server/worker-entry.ts, che lì non gira. Usa lo stesso motore e si azzera a ogni riavvio.
 * Il build lo elimina: un test controlla che non finisca nel Worker, dove un ripiego in memoria
 * renderebbe inutili i limiti.
 */
import { DatabaseSync } from 'node:sqlite'
import { QuotaEngine } from './quota-engine'
import type { OpenQuotaObject } from './quota-store'

const engines = new Map<string, QuotaEngine>()

function engineFor(name: string): QuotaEngine {
  const existing = engines.get(name)
  if (existing) return existing
  const database = new DatabaseSync(':memory:')
  const engine = new QuotaEngine({
    query: (sql, ...params) => database.prepare(sql).all(...params),
  })
  engines.set(name, engine)
  return engine
}

export const openDevQuotas: OpenQuotaObject = (name) => {
  const engine = engineFor(name)
  return {
    consume: async (...args) => engine.consume(...args),
    peek: async (...args) => engine.peek(...args),
    claimOnce: async (...args) => engine.claimOnce(...args),
    recordFailure: async (...args) => engine.recordFailure(...args),
    lockStatus: async (...args) => engine.lockStatus(...args),
    reset: async (...args) => engine.reset(...args),
  }
}
