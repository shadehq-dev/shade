import * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { sendEmail } from '../../../features/email/server/email'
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
  await sendEmail(ctx, {
    to: recipients,
    subject: oneLine(`New message from ${name} via ${context.siteName}`).slice(0, 200),
    text: [
      `${name} <${oneLine(submission.email)}> wrote via the contact form:`,
      '',
      submission.message,
      '',
      '—',
      'Reply to this email to answer them. The message is also in the inbox in your SHADE admin.'
    ].join('\n'),
    replyTo: oneLine(submission.email)
  }, 'contact-form')
}
