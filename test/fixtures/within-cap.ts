/**
 * Porta sotto il tetto di prova i limiti delle classi di email. Quelle aggiunte dal progetto valgono
 * per il suo tetto, che può essere più alto: così com'è scritto, il loro limite non sarebbe valido.
 */
export const withinCap = (ceilings: Record<string, number>, dailyCap: number) =>
  Object.fromEntries(
    Object.entries(ceilings).map(([name, ceiling]) => [name, Math.min(ceiling, dailyCap)]),
  )
