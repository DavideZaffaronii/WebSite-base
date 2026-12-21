import { DatabaseSync } from 'node:sqlite'
import type { SqlDriver } from '../../server/utils/abuse/quota-engine.ts'

/** SQLite in memoria con la stessa interfaccia usata dal Durable Object. */
export function memoryDriver(): SqlDriver {
  const database = new DatabaseSync(':memory:')
  return {
    query: (sql, ...params) => database.prepare(sql).all(...params) as Record<string, unknown>[],
  }
}
