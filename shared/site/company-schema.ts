import { z } from 'zod'
import { isValidPartitaIva, isValidPersonalCodiceFiscale } from './italian-codes.ts'

export const FORME_GIURIDICHE = [
  'ditta individuale',
  'libero professionista',
  'SNC',
  'SAS',
  'SRL',
  'SRLS',
  'SPA',
  'associazione',
] as const

export type FormaGiuridica = (typeof FORME_GIURIDICHE)[number]

/** Società di capitali: devono indicare capitale sociale e quota versata (art. 2250 c.c.). */
export const SOCIETA_DI_CAPITALI: readonly FormaGiuridica[] = ['SRL', 'SRLS', 'SPA']

/** Soggetti iscritti al Registro delle imprese. */
export const ISCRITTI_REGISTRO_IMPRESE: readonly FormaGiuridica[] = [
  'ditta individuale',
  'SNC',
  'SAS',
  ...SOCIETA_DI_CAPITALI,
]

const PERSONE_FISICHE: readonly FormaGiuridica[] = ['ditta individuale', 'libero professionista']

const text = (label: string) => z.string().trim().min(1, `${label}: dato mancante`)

const indirizzoSchema = z.strictObject({
  via: text('via e numero civico'),
  cap: z.string().regex(/^\d{5}$/, 'CAP: servono 5 cifre'),
  comune: text('comune'),
  provincia: z.string().regex(/^[A-Z]{2}$/, 'provincia: sigla di 2 lettere maiuscole'),
  paese: z.string().trim().min(1).default('Italia'),
})

/** Le cifre mostrate sono il numero intero oppure quello senza prefisso internazionale. */
function isSamePhone(e164: string, display: string): boolean {
  const full = e164.slice(1)
  const shown = display.replace(/\D/g, '').replace(/^00/, '')
  // All'estero il numero nazionale può avere uno zero iniziale che in E.164 non c'è (es. Francia)
  return [shown, shown.replace(/^0/, '')].some(
    (digits) => full.endsWith(digits) && full.length - digits.length <= 3,
  )
}

const telefonoSchema = z
  .strictObject({
    e164: z.string().regex(/^\+[1-9]\d{6,14}$/, 'telefono: formato E.164, es. +390212345678'),
    display: text('telefono da mostrare'),
  })
  .refine(({ e164, display }) => isSamePhone(e164, display), {
    message: 'il numero mostrato non corrisponde a quello in formato E.164',
    path: ['display'],
  })

export const companySchema = z
  .strictObject({
    /** true = dati fittizi del template: il build si blocca (vedi README) */
    isExample: z.boolean(),
    ragioneSociale: text('ragione sociale'),
    formaGiuridica: z.enum(FORME_GIURIDICHE),
    partitaIva: z
      .string()
      .refine(
        isValidPartitaIva,
        'partita IVA non valida: servono 11 cifre con cifra di controllo corretta',
      )
      .optional(),
    codiceFiscale: text('codice fiscale'),
    sedeLegale: indirizzoSchema,
    sedeOperativa: indirizzoSchema.optional(),
    ufficioRegistroImprese: text('ufficio del Registro delle imprese').optional(),
    numeroREA: z
      .string()
      .regex(/^[A-Z]{2}-\d{1,7}$/, 'numero REA: sigla della provincia e numero, es. MI-1234567')
      .optional(),
    /** In euro */
    capitaleSociale: z
      .number()
      .positive('capitale sociale: deve essere maggiore di zero')
      .optional(),
    /** true se il capitale sociale è interamente versato */
    interamenteVersato: z.boolean().optional(),
    socioUnico: z.boolean().default(false),
    inLiquidazione: z.boolean().default(false),
    pec: z.email('PEC non valida').optional(),
    email: z.email('email non valida'),
    telefono: telefonoSchema,
    alboProfessionale: z
      .strictObject({
        nome: text('albo: nome'),
        provincia: text('albo: provincia'),
        numero: text('albo: numero di iscrizione'),
      })
      .optional(),
    titolareTrattamento: z.strictObject({
      nome: text('titolare del trattamento: nome'),
      email: z.email('titolare del trattamento: email non valida'),
    }),
    dpo: z
      .strictObject({ nome: text('DPO: nome'), email: z.email('DPO: email non valida') })
      .optional(),
    social: z
      .record(z.string(), z.url({ protocol: /^https$/, error: 'social: serve un URL https' }))
      .optional(),
    /** L. 124/2017: contributi pubblici ricevuti */
    contributiPubblici: z
      .array(
        z.strictObject({
          ente: text('contributo: ente erogante'),
          importo: z.number().positive('contributo: importo'),
          data: z.iso.date('contributo: data in formato AAAA-MM-GG'),
          causale: text('contributo: causale'),
        }),
      )
      .optional(),
  })
  .superRefine((company, context) => {
    const require = (field: keyof typeof company, message: string) => {
      if (company[field] === undefined) {
        context.addIssue({ code: 'custom', path: [field], message })
      }
    }
    const forma = company.formaGiuridica

    if (forma !== 'associazione') {
      require('partitaIva', `partita IVA obbligatoria (forma giuridica: ${forma})`)
      require('pec', `PEC obbligatoria (forma giuridica: ${forma})`)
    }
    if (ISCRITTI_REGISTRO_IMPRESE.includes(forma)) {
      require('ufficioRegistroImprese', `ufficio del Registro delle imprese obbligatorio (${forma})`)
      require('numeroREA', `numero REA obbligatorio (${forma})`)
    }
    if (SOCIETA_DI_CAPITALI.includes(forma)) {
      require('capitaleSociale', `capitale sociale obbligatorio (${forma})`)
      require('interamenteVersato', `indicare se il capitale è interamente versato (${forma})`)
    }

    const isValidCodiceFiscale = PERSONE_FISICHE.includes(forma)
      ? isValidPersonalCodiceFiscale(company.codiceFiscale)
      : /^[89]\d{10}$/.test(company.codiceFiscale) || isValidPartitaIva(company.codiceFiscale)
    if (!isValidCodiceFiscale) {
      context.addIssue({
        code: 'custom',
        path: ['codiceFiscale'],
        message: PERSONE_FISICHE.includes(forma)
          ? 'codice fiscale non valido: servono i 16 caratteri della persona fisica'
          : 'codice fiscale non valido: servono 11 cifre',
      })
    }
  })

export type CompanyInput = z.input<typeof companySchema>
export type Company = z.output<typeof companySchema>

/** Dà suggerimenti e controllo dei tipi in `site/company.ts`; i valori li valida il build. */
export const defineCompany = (company: CompanyInput): CompanyInput => company
