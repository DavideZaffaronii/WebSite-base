import { z } from 'zod'
import { CONSENT_CATEGORIES, type CookieEntry } from './cookies.ts'

const localizedText = z.strictObject({ it: z.string().trim().min(1), en: z.string().trim().min(1) })

const cookieSchema: z.ZodType<CookieEntry> = z.strictObject({
  name: z.string().regex(/^[\w!#$%&'+.^`|~-]+\*?$/, 'nome del cookie non valido'),
  provider: z.string().trim().min(1),
  purpose: localizedText,
  duration: localizedText,
  category: z.enum(CONSENT_CATEGORIES),
  providerLocation: z.enum(['UE', 'extra-UE']),
})

export const cookiesSchema = z.array(cookieSchema).superRefine((cookies, context) => {
  const names = cookies.map((cookie) => cookie.name)
  names.forEach((name, index) => {
    if (names.indexOf(name) !== index) {
      context.addIssue({
        code: 'custom',
        path: [index, 'name'],
        message: `cookie ripetuto: ${name}`,
      })
    }
  })
})
