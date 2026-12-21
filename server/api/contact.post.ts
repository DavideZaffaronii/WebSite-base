/**
 * Form di contatto. L'ordine dei controlli va dal più economico al più costoso (docs/ANTI-ABUSO.md);
 * dimensione, origine e raffiche sono già passate in server/worker-entry.ts. Il messaggio non viene
 * salvato da nessuna parte: si risponde "ok" solo dopo che il provider ha accettato l'email.
 */
import { z } from 'zod'
import { company, limits, site } from '#site-server'
import { createContactSchema } from '../../shared/schemas/contact'
import { countLinks } from '../../shared/text'
import { contactAutoReplyEmail } from '../emails/contact-auto-reply'
import { contactNotificationEmail } from '../emails/contact-notification'
import { SUCCESS, defineProtectedHandler } from '../utils/abuse/protected-handler'
import { AbuseRejection } from '../utils/abuse/rejection'
import { sendEmail, sendEmailInBackground } from '../utils/email/mailer'

const contactSchema = createContactSchema(limits.content)

/** Involucro della richiesta. I campi del form si controllano solo dopo ALTCHA. */
const submissionSchema = z.strictObject({
  altcha: z.string().max(4000).optional(),
  formToken: z.string().max(200).optional(),
  /**
   * Campo nascosto: le persone non lo vedono, i bot lo compilano. Il nome non deve somigliare a un
   * dato che browser e gestori di password compilano da soli (es. "website", "company")
   */
  referral: z.string().default(''),
  locale: z.enum(site.locales),
  contact: z.record(z.string(), z.unknown()),
})

/** Spam evidente: si risponde come se fosse andato tutto bene, così il bot non cambia tattica. */
function rejectObviousSpam(honeypot: string, message: unknown) {
  if (honeypot !== '') throw new AbuseRejection('honeypot', 'fake_success')
  if (typeof message === 'string' && countLinks(message) >= limits.content.spamLinks) {
    throw new AbuseRejection('content:spam', 'fake_success')
  }
}

export default defineProtectedHandler({
  purpose: 'contact',
  async handler(context) {
    const { guard, readJson } = context
    await guard.enforceQuota('contactPerIp', guard.ip)

    const { altcha, formToken, referral, locale, contact: input } = await readJson(submissionSchema)
    await guard.enforceAltcha(altcha)
    await guard.enforceFormToken(formToken)
    rejectObviousSpam(referral, input.message)

    const parsed = contactSchema.safeParse(input)
    if (!parsed.success) {
      const fields = new Set(parsed.error.issues.map(({ path }) => String(path[0] ?? 'altro')))
      throw new AbuseRejection(`content:${[...fields].join(',')}`, 'invalid')
    }
    const contact = parsed.data
    await guard.enforceQuota('contactPerSender', { email: contact.email })
    await guard.enforceEmailDomain(contact.email)

    const sentAt = new Intl.DateTimeFormat(site.defaultLocale === 'it' ? 'it-IT' : 'en-GB', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/Rome',
    }).format(guard.now())
    await sendEmail(context, 'notification', {
      to: site.email.contactRecipient ?? company.email,
      replyTo: contact.email,
      tag: 'contact',
      ...contactNotificationEmail(site.defaultLocale, {
        contact,
        visitorLanguage: locale,
        sentAt,
        policyVersion: site.policyVersion,
      }),
    })

    if (site.email.autoReply) {
      const recipient = { email: contact.email }
      sendEmailInBackground(
        context,
        'autoReply',
        {
          to: contact.email,
          tag: 'contact-auto-reply',
          ...contactAutoReplyEmail(locale, {
            companyName: company.ragioneSociale,
            email: company.email,
            phone: company.telefono.display,
          }),
        },
        async () => (await guard.consume('autoReplyPerRecipient', recipient)).allowed,
      )
    }
    return SUCCESS
  },
})
