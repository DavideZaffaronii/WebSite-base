import { z } from 'zod'
import { CONSENT_CATEGORIES } from './cookies.ts'
import { LOCALES } from './locales.ts'

const hostname = z
  .string()
  .regex(
    /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/,
    'serve un dominio senza https:// e senza percorso, es. www.azienda.it',
  )

const cspOrigin = z
  .string()
  .regex(/^(?:https|wss):\/\/(?:\*\.)?[a-z0-9.-]+$/, 'serve un’origine https://, senza percorso')

/** Direttive che un servizio esterno può estendere; le altre restano fisse. */
export const EXTENDABLE_DIRECTIVES = [
  'script-src',
  'style-src',
  'img-src',
  'font-src',
  'connect-src',
  'frame-src',
  'media-src',
] as const

const serviceSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().trim().min(1),
  /** Categoria di consenso richiesta prima di caricare il servizio */
  category: z.enum(CONSENT_CATEGORIES),
  /** Domini da aggiungere alla CSP */
  csp: z.partialRecord(z.enum(EXTENDABLE_DIRECTIVES), z.array(cspOrigin)),
})

const localizedPath = z
  .strictObject({ it: z.string(), en: z.string() })
  .superRefine((paths, context) => {
    for (const locale of LOCALES) {
      if (!new RegExp(`^/${locale}/[a-z0-9/-]*[a-z0-9]$`).test(paths[locale])) {
        context.addIssue({
          code: 'custom',
          path: [locale],
          message: `il percorso deve iniziare con /${locale}/ e non finire con /`,
        })
      }
    }
  })

export const workerNameSchema = z
  .string()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,52}[a-z0-9])?$/, 'solo minuscole, numeri e trattini, massimo 54')

export const siteSchema = z
  .strictObject({
    projectName: z.string().trim().min(1),
    workerName: workerNameSchema,
    domain: hostname,
    additionalDomains: z.array(hostname),
    previewDomain: hostname.nullable(),
    mediaDomain: hostname.nullable(),
    imageTransformations: z.boolean(),
    locales: z.array(z.enum(LOCALES)).min(1),
    defaultLocale: z.enum(LOCALES),
    rootPage: z.enum(['worker', 'static']),
    themeColor: z.string().regex(/^#[0-9a-f]{6}$/i, 'colore in formato #rrggbb'),
    policyVersion: z.int().min(1),
    legalPages: z
      .object({
        privacy: localizedPath,
        cookie: localizedPath,
        legalNotice: localizedPath,
        accessibility: localizedPath,
      })
      .catchall(localizedPath),
    thirdPartyServices: z.array(serviceSchema),
    email: z.strictObject({
      sender: z.strictObject({ name: z.string().trim().min(1).max(70), address: z.email() }),
      contactRecipient: z.email().nullable(),
      autoReply: z.boolean(),
    }),
  })
  .superRefine((site, context) => {
    if (!site.locales.includes(site.defaultLocale)) {
      context.addIssue({
        code: 'custom',
        path: ['defaultLocale'],
        message: 'la lingua di default deve essere tra le lingue attive',
      })
    }
  })

export type Site = z.output<typeof siteSchema>
export type ThirdPartyService = z.output<typeof serviceSchema>

/** Dà suggerimenti e controllo dei tipi in `site/site.ts`; i valori li valida il build. */
export const defineSite = (site: z.input<typeof siteSchema>): Site => site

/** Nomi dei Worker attesi in `wrangler.jsonc`: li controlla `yarn lint`. */
export function expectedWorkerNames(workerName: string) {
  return {
    local: `${workerName}-local`,
    production: workerName,
    preview: `${workerName}-preview`,
  }
}
