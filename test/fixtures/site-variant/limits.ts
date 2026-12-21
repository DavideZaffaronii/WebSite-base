import { limits as base } from '../../../site/limits.ts'
import { defineLimits } from '../../../shared/site/limits-schema.ts'

export const limits = defineLimits({
  ...base,
  email: {
    ...base.email,
    dailyCap: 5,
    ceilings: { ...base.email.ceilings, security: 5, notification: 5, autoReply: 3 },
    timeoutMs: 1500,
  },
})
