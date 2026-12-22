/**
 * Unico punto da cui partono le email. Ogni invio consuma il tetto globale giornaliero, diviso per
 * classi di priorità (`email.ceilings` in site/limits.ts), e viene registrato solo se fallisce.
 *
 * - `sendEmail`: attende l'esito. Per le email che non si possono perdere in silenzio.
 * - `sendEmailInBackground`: parte dopo la risposta. Per le email i cui tempi non devono rivelare
 *   nulla (es. "se l'indirizzo esiste riceverai un link").
 */
import { company, limits, site } from '#site-server'
import type { EmailPriority } from '../../../modules/site/site-data'
import { capAlertEmail } from '../../emails/cap-alert'
import type { AbuseGuard } from '../abuse/guard'
import { logEvent } from '../abuse/log'
import type { ProtectedContext } from '../abuse/protected-handler'
import { QuotaUnavailableError } from '../abuse/quota-store'
import { AbuseRejection } from '../abuse/rejection'
import { runInBackground } from '../background'
import { EmailError, emailMessageSchema, type EmailMessage } from './message'
import { selectTransport } from './transports'

const DAY_SECONDS = 86_400
/** Un solo contatore per tutte le classi: cambia solo fino a che punto ognuna può arrivare */
const CAP_BUCKET = 'emails'
const CAP_SUBJECT = { key: 'email-daily-cap' }

type MailContext = Pick<ProtectedContext, 'event' | 'env' | 'guard'>

/** Consegna al provider, senza controllare il tetto. */
async function deliver({ env, guard }: MailContext, message: EmailMessage): Promise<void> {
  const parsed = emailMessageSchema.safeParse(message)
  // Non succede se i dati sono già stati controllati: è l'ultima barriera contro l'header injection
  if (!parsed.success) throw new EmailError('invalid_message')
  try {
    const signal = AbortSignal.timeout(guard.timeLimit(limits.email.timeoutMs))
    await selectTransport(env).send(parsed.data, site.email.sender, signal)
  } catch (error) {
    if (error instanceof EmailError) throw error
    const isTimeout = error instanceof Error && error.name === 'TimeoutError'
    throw new EmailError(isTimeout ? 'timeout' : 'network')
  }
}

const logFailure = (guard: AbuseGuard, detail: string) =>
  logEvent({ event: 'email_error', purpose: guard.purpose, detail })

/** Avvisa il titolare, una volta al giorno. Non conta nel tetto, che è già esaurito. */
async function alertOwner(context: MailContext): Promise<void> {
  const { guard } = context
  try {
    if (!(await guard.claimOnce('email-cap-alert', 'sent', DAY_SECONDS))) return
    logEvent({ event: 'email_cap_reached', purpose: guard.purpose })
    await deliver(context, {
      to: site.email.contactRecipient ?? company.email,
      tag: 'cap-alert',
      ...capAlertEmail(site.defaultLocale, {
        projectName: site.projectName,
        cap: limits.email.dailyCap,
      }),
    })
  } catch (error) {
    logFailure(guard, error instanceof EmailError ? error.detail : 'cap_alert')
  }
}

async function claimSlot(context: MailContext, priority: EmailPriority): Promise<boolean> {
  const { allowed, used } = await context.guard.consumeWindows(
    CAP_BUCKET,
    [{ limit: limits.email.ceilings[priority], seconds: DAY_SECONDS }],
    CAP_SUBJECT,
  )
  if (used >= limits.email.dailyCap) runInBackground(context.event, () => alertOwner(context))
  return allowed
}

/**
 * Invia e attende l'esito. Se il tetto è esaurito o il provider non accetta l'email, la richiesta
 * riceve 503 e la persona vede i contatti diretti.
 */
export async function sendEmail(
  context: MailContext,
  priority: EmailPriority,
  message: EmailMessage,
): Promise<void> {
  if (!(await claimSlot(context, priority))) {
    throw new AbuseRejection(`email_cap:${priority}`, 'unavailable')
  }
  try {
    await deliver(context, message)
  } catch (error) {
    const detail = error instanceof EmailError ? error.detail : 'errore inatteso'
    logFailure(context.guard, detail)
    throw new AbuseRejection('email_error', 'unavailable')
  }
}

/**
 * Invia dopo la risposta. `canSend` serve per i controlli che riguardano solo questa email, come il
 * limite per destinatario. Se qualcosa non va l'email non parte e resta solo una riga di log.
 */
export function sendEmailInBackground(
  context: MailContext,
  priority: EmailPriority,
  message: EmailMessage,
  canSend: () => Promise<boolean> = () => Promise.resolve(true),
): void {
  const { event, guard } = context
  runInBackground(event, async () => {
    try {
      if (!(await canSend())) return
      if (!(await claimSlot(context, priority))) {
        await guard.logBlock(`email_cap:${priority}`)
        return
      }
      await deliver(context, message)
    } catch (error) {
      if (error instanceof QuotaUnavailableError) {
        logEvent({ event: 'quota_store_error', purpose: guard.purpose, detail: error.message })
      } else {
        logFailure(guard, error instanceof EmailError ? error.detail : 'errore inatteso')
      }
    }
  })
}
