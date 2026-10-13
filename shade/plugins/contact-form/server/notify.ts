import * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { languageGroups, sendEmail } from '../../../features/email/server/email'
import type { ContactSubmission } from '../shared/schema'

const Address = z.email().max(254)

/** The valid addresses in the plugin's "Send messages to" setting (comma or line separated). */
export function recipientsOf(settings: Record<string, unknown>): string[] {
  const text = typeof settings.recipients === 'string' ? settings.recipients : ''
  return text.split(/[\s,;]+/).map(entry => entry.trim()).filter(entry => Address.safeParse(entry).success)
}

/** Header-safe: no line breaks in values that end up in headers (subject, reply-to). */
const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ').trim()

/**
 * Emails the site's people about a new submission, through the email service (decision 0012).
 * - Subject: `New message from <name> via <site name>`; reply-to is the submitter, so a reply goes to them.
 * - Plain text: name, email, message. No recipients → nothing is sent.
 */
export async function notifyNewSubmission(
  ctx: ServiceContext,
  recipients: string[],
  submission: ContactSubmission,
  context: { siteName: string }
): Promise<void> {
  if (!recipients.length) return
  const name = oneLine(submission.name)
  const email = oneLine(submission.email)
  // In each recipient's own language (decision 0019): an editor's admin language, else the site's.
  for (const { language, to } of await languageGroups(ctx.db, recipients)) {
    const dutch = language === 'nl'
    await sendEmail(ctx, {
      to,
      subject: oneLine(dutch ? `Nieuw bericht van ${name} via ${context.siteName}` : `New message from ${name} via ${context.siteName}`).slice(0, 200),
      text: [
        dutch ? `${name} <${email}> schreef via het contactformulier:` : `${name} <${email}> wrote via the contact form:`,
        '',
        submission.message,
        '',
        '—',
        dutch
          ? 'Beantwoord deze e-mail om te reageren. Het bericht staat ook in de inbox in je SHADE-beheer.'
          : 'Reply to this email to answer them. The message is also in the inbox in your SHADE admin.'
      ].join('\n'),
      replyTo: email
    }, 'contact-form')
  }
}
