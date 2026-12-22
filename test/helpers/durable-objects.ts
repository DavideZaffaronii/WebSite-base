/**
 * Sostituisce `#durable-objects` nei test unitari: le classi vere importano `cloudflare:workers`,
 * che fuori dal Worker non esiste. Sono provate in test/unit/abuse/limiter.test.ts.
 */
export {}
