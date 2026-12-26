import { limits as base } from '../../../site/limits.ts'
import { defineLimits, type LimitsInput } from '../../../shared/site/limits-schema.ts'
import { withinCap } from '../within-cap.ts'
import { FIXTURE_LIMITED, FIXTURE_READS } from './names.ts'

const DAY = 86_400
const DAILY_CAP = 5

export const limits = defineLimits({
  ...base,
  request: {
    ...base.request,
    endpoints: {
      ...base.request.endpoints,
      // Il binding della base, l'unico che c'è di sicuro in wrangler.jsonc: per provare basta
      [`${FIXTURE_READS}/**`]: {
        ...base.request.defaults,
        readBurst: { binding: 'BURST_LIMITER', ...base.burst },
      },
      [FIXTURE_LIMITED.endpoint]: base.request.defaults,
    },
    pages: {
      // Il progetto può non dichiararne: allora il suo tipo non ha proprio la chiave
      ...(base.request as LimitsInput['request']).pages,
      [FIXTURE_LIMITED.group]: {
        paths: [FIXTURE_LIMITED.root, `${FIXTURE_LIMITED.root}/**`],
        readBurst: { binding: 'BURST_LIMITER', ...base.burst },
      },
    },
  },
  quotas: {
    ...base.quotas,
    // Nel test della risposta automatica lo stesso indirizzo scrive due volte: con i valori del
    // progetto il secondo invio potrebbe essere rifiutato, o ricevere un'altra risposta automatica
    contactPerSender: { windows: [{ limit: 3, seconds: DAY }] },
    autoReplyPerRecipient: { windows: [{ limit: 1, seconds: DAY }] },
  },
  email: {
    ...base.email,
    dailyCap: DAILY_CAP,
    // 4 e non meno: nel test della risposta automatica il secondo invio deve fermarsi per il limite
    // per destinatario, non perché le automatiche hanno finito il loro spazio
    ceilings: {
      ...withinCap(base.email.ceilings, DAILY_CAP),
      security: DAILY_CAP,
      notification: DAILY_CAP,
      autoReply: 4,
    },
    timeoutMs: 1500,
  },
  // Acceso solo qui: il build normale prova che a funzione spenta l'elenco resta fuori dal Worker
  emailDomain: { ...base.emailDomain, blockDisposable: true },
})
