import type { Challenge } from 'altcha/types'
import { formLimits } from '#site-public'

/** Prova anti-bot da allegare a una richiesta. Vale per un solo invio. */
export interface AltchaProof {
  altcha: string
  formToken: string
}

interface ReceivedProof {
  proof: AltchaProof
  /** Quando è arrivata la risposta del server: il token del form è stato creato prima */
  receivedAt: number
}

interface PendingProof {
  result: Promise<ReceivedProof>
  requestedAt: number
}

/** Dopo l'80% della sua durata la challenge si chiede di nuovo: non deve scadere durante l'invio */
const MAX_AGE_MS = formLimits.challengeTtlSeconds * 1000 * 0.8
/** Margine sul tempo minimo di compilazione, misurato dal server */
const MIN_AGE_MS = formLimits.minSeconds * 1000 + 250

const CHALLENGE_TIMEOUT_MS = 10_000

/** Worker che il browser non è riuscito a scaricare, da quando la pagina è aperta */
let failedDownloads = 0

/** Il widget e il suo worker pesano: si scaricano solo quando servono, dal nostro dominio. */
async function loadWidget() {
  const [, { default: Pbkdf2Worker }] = await Promise.all([
    // Variante senza worker incorporati: quella normale richiederebbe blob: nella CSP
    import('altcha/external'),
    import('altcha/workers/pbkdf2?worker'),
  ])
  globalThis.$altcha.algorithms.set('PBKDF2/SHA-256', () => {
    const worker = new Pbkdf2Worker()
    // Se manca il file arriva un `Event` semplice; un errore del codice sarebbe un `ErrorEvent`
    worker.addEventListener('error', (event) => {
      if (!(event instanceof ErrorEvent)) failedDownloads++
    })
    return worker
  })
}

/** Fa risolvere la challenge al widget ALTCHA, in modalità invisibile: nessun clic richiesto. */
async function solve(challenge: Challenge): Promise<string> {
  await loadWidget()
  const widget = document.createElement('altcha-widget')
  widget.hidden = true
  // I metodi del widget esistono solo dopo questo evento
  const mounted = new Promise((resolve) => widget.addEventListener('load', resolve, { once: true }))
  document.body.append(widget)
  const failedBefore = failedDownloads
  // Un worker fermato dalla CSP dà lo stesso evento di uno non scaricato, ma è un difetto del sito:
  // riprovare non serve. Il browser lo segnala prima, con questo evento
  let isBlockedByPolicy = false
  const onViolation = (event: SecurityPolicyViolationEvent) => {
    if (event.effectiveDirective === 'worker-src') isBlockedByPolicy = true
  }
  document.addEventListener('securitypolicyviolation', onViolation)
  try {
    await mounted
    await widget.configure({
      challenge,
      display: 'invisible',
      // Non raccoglie i movimenti di mouse e tastiera
      humanInteractionSignature: false,
      minDuration: 0,
      workers: 2,
    })
    const result = await widget.verify()
    if (!result) {
      // Come per gli altri file del sito (`import()`): un TypeError è un problema di rete
      if (failedDownloads > failedBefore && !isBlockedByPolicy) {
        throw new TypeError('Worker di ALTCHA non scaricato')
      }
      throw new Error('Verifica ALTCHA non riuscita')
    }
    return result.payload
  } finally {
    document.removeEventListener('securitypolicyviolation', onViolation)
    widget.remove()
  }
}

/**
 * Prova anti-bot per un endpoint protetto con ALTCHA. Non mostra nulla: `prepare()` va chiamata
 * quando la persona inizia a compilare, così all'invio il calcolo è già pronto.
 *
 * `purpose` deve essere uno di `altcha.purposes` in site/limits.ts.
 */
export function useAltcha(purpose: string) {
  let pending: PendingProof | null = null

  async function request(): Promise<ReceivedProof> {
    const { challenge, formToken } = await $fetch<{ challenge: Challenge; formToken: string }>(
      '/api/challenge',
      { method: 'POST', body: { purpose }, retry: 0, timeout: CHALLENGE_TIMEOUT_MS },
    )
    const receivedAt = Date.now()
    return { proof: { altcha: await solve(challenge), formToken }, receivedAt }
  }

  function start(): PendingProof {
    const started: PendingProof = { result: request(), requestedAt: Date.now() }
    // L'errore lo riceve chi sta già aspettando in getProof(). Se non aspetta nessuno, es. la rete è
    // mancata mentre si compilava, si dimentica: altrimenti lo riceverebbe il prossimo invio, a rete
    // tornata
    started.result.catch(() => {
      if (pending === started) reset()
    })
    return started
  }

  const isFresh = ({ requestedAt }: PendingProof) => Date.now() - requestedAt < MAX_AGE_MS

  /** Inizia il calcolo. Chiamarla più volte non ha effetto. */
  function prepare(): void {
    if (!pending || !isFresh(pending)) pending = start()
  }

  /** Dimentica la prova: va fatto dopo ogni risposta del server, perché vale una volta sola. */
  function reset(): void {
    pending = null
  }

  /** Prova pronta per l'invio, dopo il tempo minimo di compilazione. */
  async function getProof(): Promise<AltchaProof> {
    prepare()
    const { proof, receivedAt } = await pending!.result
    // Dalla risposta e non dalla richiesta: su una rete lenta la richiesta può metterci secondi ad
    // arrivare, e il server conta il tempo da quando ha creato il token
    const wait = receivedAt + MIN_AGE_MS - Date.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    return proof
  }

  return { prepare, getProof, reset }
}
