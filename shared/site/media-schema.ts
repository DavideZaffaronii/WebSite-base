import { z } from 'zod'
import type { MediaImage } from './media.ts'

const mediaImageSchema: z.ZodType<MediaImage> = z.strictObject({
  hash: z.string().regex(/^[0-9a-f]{16}$/),
  width: z.int().min(1),
  height: z.int().min(1),
  widths: z.array(z.int().min(1)).min(1),
  color: z.string().regex(/^#[0-9a-f]{6}$/),
  decorative: z.boolean(),
  alt: z.strictObject({ it: z.string(), en: z.string() }),
})

export const mediaManifestSchema = z.record(
  z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'nome: solo minuscole, numeri e trattini'),
  mediaImageSchema,
)
