import { limits as base } from '../../../site/limits.ts'
import { defineLimits } from '../../../shared/site/limits-schema.ts'

export const limits = defineLimits({
  ...base,
  email: {
    ...base.email,
    dailyCap: 5,
    // 4 e non meno: nel test della risposta automatica il secondo invio deve fermarsi per il limite
    // per destinatario, non perché le automatiche hanno finito il loro spazio
    ceilings: { ...base.email.ceilings, security: 5, notification: 5, autoReply: 4 },
    timeoutMs: 1500,
  },
  // Acceso solo qui: il build normale prova che a funzione spenta l'elenco resta fuori dal Worker
  emailDomain: { ...base.emailDomain, blockDisposable: true },
})
