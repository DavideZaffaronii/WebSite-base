/**
 * Contenuto del cookie del consenso: lo scrive vanilla-cookieconsent nel browser e il server lo
 * reimposta con gli stessi attributi (server/api/consent.post.ts).
 */
import { z } from 'zod'
import { CONSENT_CATEGORIES, CONSENT_DAYS, type ConsentCategory } from '../../shared/site/cookies'

interface ConsentRules {
  /** Categorie facoltative presenti nel registro */
  optionalCategories: readonly ConsentCategory[]
  policyVersion: number
  now: number
}

/** Accetta solo i campi previsti, con le categorie e la versione attuali del sito. */
export function consentRecordSchema({ optionalCategories, policyVersion, now }: ConsentRules) {
  const allowed = new Set<ConsentCategory>(['necessary', ...optionalCategories])
  const category = z.enum(CONSENT_CATEGORIES).refine((name) => allowed.has(name))
  const timestamp = z.iso.datetime()
  return z.strictObject({
    categories: z
      .array(category)
      .max(CONSENT_CATEGORIES.length)
      .refine((names) => names.includes('necessary') && new Set(names).size === names.length),
    revision: z.literal(policyVersion),
    data: z.null(),
    consentTimestamp: timestamp,
    consentId: z.uuid(),
    // La base non divide le categorie in singoli servizi: gli elenchi sono sempre vuoti
    services: z.partialRecord(category, z.array(z.never())),
    languageCode: z.string().regex(/^[a-z]{2}$/),
    lastConsentTimestamp: timestamp,
    expirationTime: z
      .int()
      .min(now + 1000)
      // Un minuto di margine per gli orologi non allineati
      .max(now + CONSENT_DAYS * 86_400_000 + 60_000),
  })
}
