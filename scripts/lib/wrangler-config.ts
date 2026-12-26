import type { Unstable_Config } from 'wrangler'
import { expectedWorkerNames, type Site } from '../../shared/site/site-schema.ts'
import type { LimitsInput } from '../../shared/site/limits-schema.ts'
import type { Templates } from '../../shared/site/template-schema.ts'
import { requiredProjectVars, type ProjectEnv } from './project-env.ts'
import {
  LOCAL_ENV,
  canonicalValue,
  findOutdatedExamples,
  findPublishedLeftovers,
  isLeftover,
} from './template-values.ts'

export { LOCAL_ENV }

/** Gli ambienti in più, aggiunti da un progetto, passano gli stessi controlli di quelli della base. */
export type WranglerEnvConfig = Pick<
  Unstable_Config,
  | 'name'
  | 'vars'
  | 'secrets'
  | 'routes'
  | 'ratelimits'
  | 'durable_objects'
  | 'r2_buckets'
  | 'observability'
  | 'workers_dev'
>

const BASE_SECRETS = ['ALTCHA_HMAC_KEY', 'LOG_HMAC_KEY']
const SECRET_LIKE_NAME = /KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL/i
/** Riservate ai test (TEST_HOOKS, TEST_*_URL): si passano solo da riga di comando */
const TEST_VAR = /^TEST_/
/**
 * L'unica scrittura di un `namespace_id` che non lascia dubbi. Wrangler accetta qualunque testo e lo
 * passa com'è; come Cloudflare legga `"1e3"`, `"0x3E9"` o `"01001"` non è documentato, e se li leggesse
 * come 1000 o 1001 il contatore sarebbe quello di un altro progetto senza che nessun confronto lo veda.
 */
const PLAIN_INTEGER = /^[1-9]\d*$/

interface ProjectConfig {
  site: Site
  limits: LimitsInput
  /** Da site/env.ts: variabili pubbliche con un nome da segreto */
  publicVars: readonly string[]
  /** Da site/env.ts: variabili e segreti del progetto */
  projectEnv: ProjectEnv
  /** Da site/template.ts: valori di esempio dei template da cui nasce il progetto */
  templates?: Templates
  /** Da site/company.ts: con dati aziendali veri non è un template, è un sito */
  company?: { isExample: boolean }
}

function environmentProblems(
  env: string,
  config: WranglerEnvConfig,
  { site, limits, publicVars, projectEnv, templates }: ProjectConfig,
) {
  const problems: string[] = []
  const vars = Object.keys(config.vars)

  const appEnv = env === LOCAL_ENV ? 'development' : env
  if (config.vars.APP_ENV !== appEnv) problems.push(`vars.APP_ENV deve essere "${appEnv}"`)
  for (const name of vars.filter(
    (name) => SECRET_LIKE_NAME.test(name) && !publicVars.includes(name),
  )) {
    problems.push(
      `vars.${name} sembra un segreto: si imposta come in docs/SEGRETI.md. Se non lo è, dichiaralo in publicVars di site/env.ts`,
    )
  }
  const required = config.secrets?.required ?? []
  for (const name of publicVars.filter((name) => required.includes(name))) {
    problems.push(`${name} è in secrets.required: non può stare in publicVars di site/env.ts`)
  }
  for (const name of vars.filter((name) => TEST_VAR.test(name))) {
    problems.push(`vars.${name} serve solo ai test e non può stare in wrangler.jsonc`)
  }

  const expected =
    config.vars.EMAIL_PROVIDER === 'brevo' ? [...BASE_SECRETS, 'BREVO_API_KEY'] : BASE_SECRETS
  for (const name of expected.filter((name) => !required.includes(name))) {
    problems.push(`secrets.required non contiene ${name}`)
  }
  for (const name of requiredProjectVars(projectEnv)) {
    if (required.includes(name) || vars.includes(name)) continue
    problems.push(
      `manca ${name}, obbligatoria in site/env.ts: un segreto va in secrets.required, il resto in vars`,
    )
  }

  const burst = config.ratelimits.find(({ name }) => name === 'BURST_LIMITER')
  const { limit, periodSeconds } = limits.burst
  if (burst?.simple.limit !== limit || burst.simple.period !== periodSeconds) {
    problems.push(
      `ratelimits.BURST_LIMITER deve coincidere con burst in site/limits.ts (${limit} ogni ${periodSeconds} secondi)`,
    )
  }
  // Il primo livello non arriva mai sull'account: lì il numero lo legge solo l'emulatore
  for (const { name, namespace_id } of env === LOCAL_ENV ? [] : config.ratelimits) {
    if (PLAIN_INTEGER.test(namespace_id)) continue
    // Un valore di esempio rimasto ha già la sua riga, che dice anche come è scritto
    if (isLeftover('namespace_id', namespace_id, site.workerName, templates)) continue
    problems.push(
      `ratelimits.${name} ha un namespace_id che non è un numero intero positivo scritto con sole cifre (${JSON.stringify(namespace_id)}): niente zeri iniziali, segni, spazi o altre notazioni (docs/DEPLOY.md, passo 2)`,
    )
  }
  const { defaults, endpoints, pages = {} } = limits.request
  const burstBindings = [defaults, ...Object.values(endpoints)].map((rule) => rule.burstBinding)
  for (const name of new Set(burstBindings)) {
    if (name && !config.ratelimits.some((ratelimit) => ratelimit.name === name)) {
      problems.push(`manca ratelimits.${name}, usato in site/limits.ts`)
    }
  }
  // Letture: quelle degli endpoint, poi quelle dei gruppi di pagine
  const readBursts = [
    ...Object.entries(endpoints).map(([endpoint, rule]) => [endpoint, rule.readBurst] as const),
    ...Object.entries(pages).map(
      ([group, { readBurst }]) => [`pages.${group}`, readBurst] as const,
    ),
  ].flatMap(([owner, readBurst]) => (readBurst ? [{ owner, ...readBurst }] : []))
  for (const { owner, binding, limit, periodSeconds } of readBursts) {
    const found = config.ratelimits.find(({ name }) => name === binding)?.simple
    if (found?.limit !== limit || found.period !== periodSeconds) {
      problems.push(
        `ratelimits.${binding} deve esistere e coincidere con readBurst di ${owner} in site/limits.ts (${limit} ogni ${periodSeconds} secondi)`,
      )
    }
  }
  // Un binding rimasto dopo aver tolto la sua regola fa credere che un limite ci sia ancora
  const used = ['BURST_LIMITER', ...burstBindings, ...readBursts.map(({ binding }) => binding)]
  for (const { name } of config.ratelimits.filter((ratelimit) => !used.includes(ratelimit.name))) {
    problems.push(
      `il binding ${name} di ratelimits non è usato in site/limits.ts: toglilo da ogni ambiente, oppure dichiara la regola che lo usa (burstBinding o readBurst)`,
    )
  }
  if (!config.durable_objects.bindings.some(({ name }) => name === 'LIMITER')) {
    problems.push('manca il binding Durable Object LIMITER')
  }
  const media = config.r2_buckets.find(({ binding }) => binding === 'MEDIA')
  if (media?.jurisdiction !== 'eu') {
    problems.push('r2_buckets: MEDIA deve esistere con "jurisdiction": "eu"')
  }
  if (config.observability?.logs?.invocation_logs !== false) {
    problems.push('observability.logs.invocation_logs deve essere false (docs/ANTI-ABUSO.md)')
  }
  return problems
}

const routePatterns = ({ routes }: WranglerEnvConfig) =>
  (routes ?? []).map((route) => (typeof route === 'string' ? route : route.pattern))

const duplicates = (values: (string | undefined)[]) =>
  values.filter((value, index) => value !== undefined && values.indexOf(value) !== index)

/**
 * L'elenco di site/template.ts che non dice più ciò che c'è in wrangler.jsonc. Chi mantiene un template
 * deve aggiornarlo. Ma si chiama come il template anche un progetto nato da lui che ha già cambiato i
 * valori e non `workerName`: aggiornando l'elenco ci metterebbe i propri, e nessun controllo lo
 * fermerebbe più. Con dati aziendali veri è di certo un progetto, e deve solo cambiare nome; con quelli
 * di esempio non si può sapere, e si dicono le due cose.
 */
function templateListProblems(
  configs: Record<string, object>,
  { site, company, templates = [] }: ProjectConfig,
): string[] {
  const outdated = findOutdatedExamples(configs, site.workerName, templates)
  if (outdated.length === 0) return []
  const name = site.workerName
  if (company?.isExample === false) {
    return [
      `site/site.ts → workerName: è ancora "${name}", quello del template da cui è nato il progetto, ma qui i valori non sono più i suoi. Il deploy sostituirebbe quel Worker: scegline uno suo (docs/DEPLOY.md, passo 2). site/template.ts resta com'è`,
    ]
  }
  return [
    ...outdated,
    `se questo non è il template ma un progetto nato dal template "${name}", lascia site/template.ts com'è: in site/site.ts scegli un workerName suo (docs/DEPLOY.md, passo 2)`,
  ]
}

/** Incongruenze tra wrangler.jsonc (file statico) e la configurazione in `site/`. */
export function findWranglerProblems(
  configs: Record<string, WranglerEnvConfig>,
  project: ProjectConfig,
): string[] {
  const { site, templates = [] } = project
  const names = expectedWorkerNames(site.workerName)
  const expectedNames: Record<string, string> = {
    [LOCAL_ENV]: names.local,
    production: names.production,
    preview: names.preview,
  }
  /** Senza i `name` che hanno già la loro riga: quale nome serve lo dice quella */
  const otherValues: Record<string, object> = {}
  const problems = Object.entries(configs).flatMap(([env, config]) => {
    const own = environmentProblems(env, config, project)
    const expected = expectedNames[env]
    const misnamed = expected !== undefined && config.name !== expected
    if (misnamed) {
      own.unshift(`name è "${config.name}", ma da site/site.ts deve essere "${expected}"`)
    }
    // Chi rinomina il progetto e dimentica `name` leggerebbe due righe per lo stesso errore
    otherValues[env] = misnamed ? { ...config, name: undefined } : config
    return own.map((problem) => `${env || 'primo livello (locale)'} → ${problem}`)
  })

  problems.push(
    ...findPublishedLeftovers(otherValues, site.workerName, templates),
    ...templateListProblems(configs, project),
  )

  const { production, preview } = configs
  if (!production) problems.push('manca env.production')
  else if (!routePatterns(production).includes(site.domain)) {
    problems.push(`production → routes deve contenere il dominio di site/site.ts (${site.domain})`)
  }
  if (preview) {
    const patterns = routePatterns(preview)
    if (patterns.includes(site.domain)) {
      problems.push('preview → routes contiene il dominio di produzione')
    }
    if (site.previewDomain && !patterns.includes(site.previewDomain)) {
      problems.push(`preview → routes deve contenere previewDomain (${site.previewDomain})`)
    }
  }

  const all = Object.values(configs)
  const shared = [
    ...duplicates(
      all.flatMap(({ ratelimits }) =>
        ratelimits.map((item) => canonicalValue('namespace_id', item.namespace_id)),
      ),
    ),
    ...duplicates(all.flatMap(({ r2_buckets }) => r2_buckets.map((item) => item.bucket_name))),
  ]
  if (shared.length > 0) {
    problems.push(`valori condivisi tra ambienti diversi, che vanno separati: ${shared.join(', ')}`)
  }
  return problems
}
