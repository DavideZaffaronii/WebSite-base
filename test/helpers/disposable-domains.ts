/** Sostituisce `#disposable-domains` nei test unitari: elenco disattivato, come nel default. */
export const loadDisposableCheck: (() => Promise<(domain: string) => boolean>) | null = null
