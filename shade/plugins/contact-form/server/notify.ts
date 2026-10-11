import type { ContactSubmission } from '../shared/schema'

export interface NotificationTransport {
  /** Sends one plain-text email. */
  send(message: { to: string[], subject: string, text: string, replyTo?: string }): Promise<void>
}

/**
 * Emails the site's admins about a new submission.
 *
 * Needs SMTP. Options (ask before adding a dependency): `nodemailer` (standard), or a minimal SMTP
 * client. Configure via plugin settings / env (`CONTACT_FORM_SMTP_URL`, recipients) injected by the
 * API — this function receives a ready `transport` and recipient list, it never reads env.
 *
 * - Subject: `New message from <name> via <site name>`; `replyTo` = the submitter's email so admins can reply.
 * - Body: name, email, page, message, link to the admin inbox. Plain text only (no HTML injection risk).
 * - Strip CR/LF from name/email before putting them in headers (header injection).
 * - No recipients → do nothing.
 */
export async function sendNotificationEmail(
  _transport: NotificationTransport,
  _recipients: string[],
  _submission: ContactSubmission,
  _context: { siteName: string, inboxUrl: string }
): Promise<void> {
  // TODO(07-plugins)
  throw new Error('Not implemented')
}
