import { z } from 'zod'

const DAY_SECONDS = 86_400

/** I dati legati a IP ed email non restano oltre 24 ore: nessuna finestra può essere più lunga. */
const windowSchema = z.strictObject({
  limit: z.int().min(1),
  seconds: z.int().min(1).max(DAY_SECONDS, 'finestra massima: 24 ore (86400 secondi)'),
})

/** Quota con una o più finestre scorrevoli: devono essere rispettate tutte insieme. */
const quotaSchema = z.strictObject({ windows: z.array(windowSchema).min(1) })

/** Blocco temporaneo dopo troppi fallimenti (es. login). */
const lockoutSchema = z.strictObject({
  maxFailures: z.int().min(1),
  windowSeconds: z.int().min(1).max(DAY_SECONDS),
  blockSeconds: z.int().min(1).max(DAY_SECONDS),
})

/** I formati dei form e dei file che un sito riceve di solito. */
const CONTENT_TYPES = [
  'application/json',
  'application/x-www-form-urlencoded',
  'multipart/form-data',
  'application/octet-stream',
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const

/**
 * Un formato fuori dall'elenco si dichiara con il motivo, come le altre eccezioni. Sempre un tipo solo
 * e scritto come lo si confronta: niente `*`, maiuscole o parametri (`; charset=…`), che non
 * corrisponderebbero mai o ammetterebbero anche ciò a cui non si è pensato.
 */
const otherContentType = z
  .strictObject({
    type: z
      .string()
      .regex(/^[a-z]+\/[a-z0-9][a-z0-9.+-]*$/, 'serve un tipo intero e minuscolo, es. image/heic'),
    reason: z.string().min(10),
  })
  .transform(({ type }) => type)

/** Nome di un binding di `ratelimits` in wrangler.jsonc */
const bindingName = z.string().regex(/^[A-Z][A-Z0-9_]*$/)
/** Gli unici periodi che Cloudflare accetta per `ratelimits` */
const burstPeriod = z.union([z.literal(10), z.literal(60)])

/** Regole per chi non ne ha di proprie, e parte comune di quelle di un endpoint */
const policySchema = z.strictObject({
  contentTypes: z.array(z.union([z.enum(CONTENT_TYPES), otherContentType])).min(1),
  /** Byte massimi del body, contati mentre viene letto */
  maxBodyBytes: z.int().min(0),
  /**
   * Controllo dell'origine. Solo un endpoint chiamato da un altro server e autenticato con un
   * segreto può essere esentato, dichiarando il motivo.
   */
  origin: z
    .union([
      z.literal('same-site'),
      z.strictObject({ exempt: z.literal(true), reason: z.string().min(10) }),
    ])
    .default('same-site'),
  /**
   * Binding di wrangler.jsonc che conta le raffiche. Per un limite diverso (es. un webhook, che
   * arriva sempre da pochi IP) si aggiunge un binding a `ratelimits`, in ogni ambiente.
   */
  burstBinding: bindingName.default('BURST_LIMITER'),
})

/** Percorso esatto, oppure con `/**` finale */
const pathPattern = z.string().regex(/^\/[\w/.-]*(?:\/\*\*)?$/)

/** Un contatore di `ratelimits` per le letture, con i valori che ha in wrangler.jsonc */
const readBurstSchema = z.strictObject({
  binding: bindingName,
  limit: z.int().min(1),
  periodSeconds: burstPeriod,
})

const endpointSchema = policySchema.extend({
  /**
   * Conta le raffiche anche sulle letture (GET e HEAD), che di norma passano senza limiti. Vuole un
   * binding suo in `ratelimits`, in ogni ambiente, con questi stessi valori (lo controlla yarn lint):
   * una pagina fa più letture a visita, quindi serve un limite più largo di quello delle scritture.
   * Non si può dichiarare in `defaults`, dove varrebbe per ogni pagina del sito.
   */
  readBurst: readBurstSchema.optional(),
})

/**
 * Raffiche sulle letture di un gruppo di pagine rese dal Worker, es. l'area riservata di una web app
 * (docs/ANTI-ABUSO.md). I percorsi si scrivono senza la lingua: `/account` vale per `/it/account` e
 * `/en/account`. Tutto il gruppo ha un solo contatore per IP, in ogni lingua.
 */
const pageGroupSchema = z.strictObject({
  paths: z.array(pathPattern).min(1),
  readBurst: readBurstSchema,
})

export const limitsSchema = z
  .strictObject({
    request: z.strictObject({
      /** Regole per gli endpoint non elencati: le più strette */
      defaults: policySchema,
      endpoints: z.record(pathPattern, endpointSchema),
      /** Gruppi di pagine con un limite sulle letture, ognuno con un nome. Di serie nessuno */
      pages: z.record(z.string().regex(/^[a-z][a-z0-9-]*$/), pageGroupSchema).default({}),
    }),
    burst: z.strictObject({
      limit: z.int().min(1),
      periodSeconds: burstPeriod,
    }),
    quotaStore: z.strictObject({
      timeoutMs: z.int().min(100).max(5000),
      /** Giurisdizione dei dati fuori dal locale; null = usa `locationHint` */
      jurisdiction: z.enum(['eu']).nullable(),
      locationHint: z.enum(['weur', 'eeur']).nullable(),
    }),
    quotas: z.record(z.string(), quotaSchema),
    lockouts: z.record(z.string(), lockoutSchema),
    email: z.strictObject({
      /** Tetto globale su 24 ore scorrevoli, sotto la quota del provider */
      dailyCap: z.int().min(1),
      /** Fino a che punto del tetto può arrivare ogni classe di email */
      ceilings: z.record(z.string(), z.int().min(0)),
      timeoutMs: z.int().min(500).max(20_000),
    }),
    altcha: z.strictObject({
      /** Scopi per cui si può chiedere una challenge: vale solo per l'endpoint che dichiara lo stesso */
      purposes: z.array(z.string().regex(/^[a-z][a-z0-9-]*$/)).min(1),
      ttlSeconds: z.int().min(60).max(3600),
      /** Iterazioni PBKDF2 per tentativo. Su Workers il massimo è 100.000 */
      cost: z.int().min(1000).max(100_000),
      /** Tentativi richiesti al dispositivo, per livello crescente di difficoltà */
      levels: z
        .array(z.strictObject({ min: z.int().min(1), max: z.int().min(2).max(10_000) }))
        .min(1),
      escalation: z.strictObject({
        /** Challenge già chieste dallo stesso IP nella finestra di `challengePerIp` */
        perIp: z.array(z.int().min(1)),
        /** Challenge chieste da chiunque per lo stesso scopo */
        perPurpose: z.strictObject({
          windowSeconds: z.int().min(60).max(DAY_SECONDS),
          thresholds: z.array(z.int().min(1)),
        }),
      }),
    }),
    form: z.strictObject({
      minSeconds: z.int().min(0).max(60),
      tokenTtlSeconds: z.int().min(60).max(DAY_SECONDS),
    }),
    content: z.strictObject({
      nameMaxLength: z.int().min(1),
      emailMaxLength: z.int().min(6).max(254),
      messageMaxLength: z.int().min(1),
      maxLinks: z.int().min(0),
      /** Da questo numero di link il messaggio è spam evidente: successo finto, nessuna email */
      spamLinks: z.int().min(1),
    }),
    emailDomain: z.strictObject({
      checkMx: z.boolean(),
      resolverUrl: z.url({ protocol: /^https$/ }),
      timeoutMs: z.int().min(100).max(1500),
      blockDisposable: z.boolean(),
      blockedDomains: z.array(z.string()),
    }),
  })
  .superRefine((limits, context) => {
    for (const [name, ceiling] of Object.entries(limits.email.ceilings)) {
      if (ceiling > limits.email.dailyCap) {
        context.addIssue({
          code: 'custom',
          path: ['email', 'ceilings', name],
          message: `supera il tetto globale (${limits.email.dailyCap})`,
        })
      }
    }
    limits.altcha.levels.forEach(({ min, max }, index) => {
      if (min >= max) {
        context.addIssue({
          code: 'custom',
          path: ['altcha', 'levels', index],
          message: 'min deve essere minore di max',
        })
      }
    })
    // Il form usa la challenge fino all'80% della durata, e prima deve aspettare il tempo minimo
    if (limits.altcha.ttlSeconds * 0.8 <= limits.form.minSeconds + 20) {
      context.addIssue({
        code: 'custom',
        path: ['altcha', 'ttlSeconds'],
        message: 'troppo breve rispetto a form.minSeconds: la challenge scadrebbe prima dell’invio',
      })
    }
    if (limits.content.spamLinks <= limits.content.maxLinks) {
      context.addIssue({
        code: 'custom',
        path: ['content', 'spamLinks'],
        message: 'deve essere maggiore di maxLinks',
      })
    }
  })

export type Limits = z.output<typeof limitsSchema>
export type LimitsInput = z.input<typeof limitsSchema>
export type EndpointPolicy = z.output<typeof endpointSchema>
export type ReadBurst = z.output<typeof readBurstSchema>
export type Quota = z.output<typeof quotaSchema>
export type Lockout = z.output<typeof lockoutSchema>

/** Conserva i nomi delle quote e delle classi di email, così un refuso è un errore di tipo. */
export const defineLimits = <const T extends LimitsInput>(limits: T): T => limits
