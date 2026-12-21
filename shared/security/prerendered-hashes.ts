const store = globalThis as typeof globalThis & { prerenderedScriptHashes?: Set<string> }

/**
 * Hash degli script inline trovati nelle pagine prerenderizzate. Li raccoglie il plugin del server
 * durante il prerender e li legge modules/worker/ per scrivere `_headers`: il prerender gira nello
 * stesso processo del build, ma in un bundle separato, quindi si passa da `globalThis`.
 */
export const prerenderedScriptHashes = (): Set<string> =>
  (store.prerenderedScriptHashes ??= new Set())
