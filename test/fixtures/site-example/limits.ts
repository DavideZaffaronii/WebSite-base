import { defineLimits } from '../../../shared/site/limits-schema.ts'
import { limits as project } from '../../../site/limits.ts'
import { withinCap } from '../within-cap.ts'

const DAY = 86_400
const DAILY_CAP = 250
const JSON_ONLY = ['application/json'] as const

/** Valori della base fissi, più ciò che il progetto ha aggiunto con altri nomi. */
export const limits = defineLimits({
  request: {
    defaults: { contentTypes: [...JSON_ONLY], maxBodyBytes: 16_384 },
    endpoints: {
      ...project.request.endpoints,
      '/api/contact': { contentTypes: [...JSON_ONLY], maxBodyBytes: 24_576 },
      '/api/challenge': { contentTypes: [...JSON_ONLY], maxBodyBytes: 1024 },
      '/api/consent': { contentTypes: [...JSON_ONLY], maxBodyBytes: 4096 },
    },
  },
  burst: { limit: 20, periodSeconds: 60 },
  quotaStore: { timeoutMs: 1000, jurisdiction: 'eu', locationHint: null },
  quotas: {
    ...project.quotas,
    contactPerIp: {
      windows: [
        { limit: 3, seconds: 600 },
        { limit: 10, seconds: DAY },
      ],
    },
    contactPerSender: { windows: [{ limit: 3, seconds: DAY }] },
    autoReplyPerRecipient: { windows: [{ limit: 1, seconds: DAY }] },
    challengePerIp: { windows: [{ limit: 30, seconds: 600 }] },
  },
  lockouts: { ...project.lockouts },
  email: {
    dailyCap: DAILY_CAP,
    ceilings: {
      ...withinCap(project.email.ceilings, DAILY_CAP),
      security: 250,
      notification: 250,
      autoReply: 150,
    },
    timeoutMs: 8000,
  },
  altcha: {
    purposes: [...project.altcha.purposes],
    ttlSeconds: 600,
    cost: 5000,
    levels: [
      { min: 300, max: 600 },
      { min: 900, max: 1500 },
      { min: 2000, max: 3000 },
    ],
    escalation: { perIp: [5, 15], perPurpose: { windowSeconds: 600, thresholds: [60, 300] } },
  },
  form: { minSeconds: 3, tokenTtlSeconds: 7200 },
  content: {
    nameMaxLength: 100,
    emailMaxLength: 254,
    messageMaxLength: 5000,
    maxLinks: 3,
    spamLinks: 10,
  },
  emailDomain: {
    checkMx: true,
    resolverUrl: 'https://cloudflare-dns.com/dns-query',
    timeoutMs: 1500,
    blockDisposable: false,
    blockedDomains: [],
  },
})
