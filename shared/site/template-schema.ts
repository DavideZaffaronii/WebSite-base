import { z } from 'zod'
import { workerNameSchema } from './site-schema.ts'

/** Un nome di campo di wrangler.jsonc, es. `namespace_id` o il nome di una variabile, con i valori da non lasciare in un progetto */
const examplesSchema = z
  .record(
    z.string().regex(/^[a-z]\w*$/i, 'serve il nome di un campo di wrangler.jsonc'),
    z.array(z.string().trim().min(1)).min(1),
  )
  .refine((examples) => Object.keys(examples).length > 0, 'elenca almeno un campo')

/**
 * Cosa fare con un valore rimasto, campo per campo: è la fine del messaggio che lo segnala. Un template
 * lo scrive per i campi che conosce solo lui, es. `database_id`, con il rimando alla sua guida.
 */
const hintsSchema = z.record(z.string(), z.string().trim().min(1))

const templateSchema = z
  .strictObject({
    workerName: workerNameSchema,
    examples: examplesSchema,
    hints: hintsSchema.optional(),
  })
  .refine(
    ({ examples, hints = {} }) => Object.keys(hints).every((key) => key in examples),
    'ogni suggerimento (hints) riguarda un campo elencato in examples',
  )

export const templatesSchema = z
  .array(templateSchema)
  .refine(
    (templates) => new Set(templates.map(({ workerName }) => workerName)).size === templates.length,
    'ogni template compare una volta sola',
  )

export type Templates = z.output<typeof templatesSchema>

/** Dà suggerimenti e controllo dei tipi in `site/template.ts`; i valori li controlla `yarn lint`. */
export const defineTemplates = (templates: z.input<typeof templatesSchema>): Templates => templates
