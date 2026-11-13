import * as z from 'zod'
import { Timestamp, Id, ListQuery } from '../../../kernel/common.ts'

/*
 * The email service (decision 0010): plugins and core send plain-text mail through one interface; the
 * client chooses the driver (SMTP or Brevo) and enters its settings in the admin.
 */

export const EmailDriverName = z.enum(['smtp', 'brevo'])
export type EmailDriverName = z.infer<typeof EmailDriverName>

/** Settings of the email service, without secrets (the SMTP password and the Brevo API key). */
export const EmailSettings = z.object({
  driver: EmailDriverName,
  /** Sender shown to recipients. */
  fromName: z.string().trim().min(1).max(100),
  fromAddress: z.email().max(254),
  smtp: z.object({
    host: z.string().trim().max(253).regex(/^[a-z0-9.-]+$/i, 'A host name, e.g. smtp.example.org').or(z.literal('')),
    port: z.number().int().min(1).max(65535),
    /** TLS from the start (port 465); otherwise STARTTLS is required. */
    secure: z.boolean(),
    username: z.string().trim().max(254)
  })
})
export type EmailSettings = z.infer<typeof EmailSettings>

/** What the admin sees: the settings, whether secrets are stored, and whether sending is possible. */
export interface EmailSettingsView {
  settings: EmailSettings | null
  secrets: { smtpPassword: boolean, brevoApiKey: boolean }
  /** All settings the chosen driver needs are present, and the stored secret can be read. */
  configured: boolean
  /**
   * A secret is stored but cannot be opened (the server's `APP_SECRET` changed since it was saved): it must be
   * entered again. `configured` is then false.
   */
  secretUnreadable: boolean
  /**
   * Brevo's webhook for bounces and complaints (decision 0010 point 29); null with SMTP. `address` is the address to paste into
   * Brevo, given only in the answer that made it (a new one replaces it); `set` says one exists, `eventLately` whether an
   * event arrived in the last 30 days.
   */
  webhook: { set: boolean, address: string | null, eventLately: boolean } | null
}

/** Secrets: a string replaces the stored one, `null` removes it, absent keeps it; a blank one is refused. */
export const UpdateEmailSettingsInput = EmailSettings.extend({
  smtpPassword: z.string().trim().min(1).max(500).nullable().optional(),
  brevoApiKey: z.string().trim().min(1).max(500).nullable().optional()
})
export type UpdateEmailSettingsInput = z.infer<typeof UpdateEmailSettingsInput>

/** One plain-text email. Plain text only: no HTML from user input ever reaches a mail. */
/** The types a file sent with an email may have: an invoice, an appointment for a calendar, a table, a picture. */
export const EMAIL_ATTACHMENT_TYPES = ['application/pdf', 'text/calendar', 'text/csv', 'image/png', 'image/jpeg'] as const
/** At most this much together, before base64: what mail servers take without trouble. */
export const EMAIL_ATTACHMENTS_MAX_BYTES = 10 * 1024 * 1024

/**
 * A file sent with an email (an invoice), its bytes as base64, so a message that waits to be tried again keeps it. Its
 * name is plain: letters, digits, spaces and `._-`, with an extension.
 */
export const EmailAttachment = z.object({
  filename: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,95}\.[A-Za-z0-9]{1,5}$/, 'A plain file name with an extension, such as factuur-2026-0001.pdf'),
  contentType: z.enum(EMAIL_ATTACHMENT_TYPES),
  content: z.base64().min(1)
})
export type EmailAttachment = z.infer<typeof EmailAttachment>

/** Bytes as an attachment's `content`. */
export const attachmentContent = (bytes: Uint8Array): string => {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/**
 * A subject as it is sent: one line (line breaks become spaces, which also keeps a header from being split), trimmed,
 * and cut at 200 characters, so a long site or customer name never makes the mail invalid. Callers pass it as they
 * build it; none needs to clean it.
 */
export const EmailSubject = z.string().transform(subject => subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 200)).pipe(z.string().min(1))

export const EmailMessage = z.object({
  to: z.array(z.email().max(254)).min(1).max(50),
  subject: EmailSubject,
  text: z.string().max(100_000),
  replyTo: z.string().trim().pipe(z.email().max(254)).optional(),
  attachments: z.array(EmailAttachment).max(5).refine(
    files => files.reduce((sum, file) => sum + Math.floor(file.content.length * 3 / 4), 0) <= EMAIL_ATTACHMENTS_MAX_BYTES,
    'At most 10 MB of attachments together'
  ).optional()
})
export type EmailMessage = z.infer<typeof EmailMessage>

export const SendTestEmailInput = z.object({ to: z.email().max(254) })

/** One sent (or failed) email in the log; no body, it may hold personal data. */
/** An email log entry's status: `suppressed`, `bounced` and `complained` come with decision 0010 point 29, `limited` (over the day's limit, not sent) with 0002 point 17. */
export const EmailStatus = z.enum(['sent', 'failed', 'retrying', 'suppressed', 'bounced', 'complained', 'limited'])
export type EmailStatus = z.infer<typeof EmailStatus>

export const EmailLogEntry = z.object({
  id: Id,
  to: z.array(z.string()),
  subject: z.string(),
  /** What sent it: `forms`, `test`. */
  source: z.string(),
  /** `retrying`: it failed and is tried again later, on the queue; `failed`: every attempt failed. */
  status: EmailStatus,
  error: z.string().nullable(),
  /** How often it was tried. */
  attempts: z.number().int(),
  createdAt: Timestamp
})
export type EmailLogEntry = z.infer<typeof EmailLogEntry>

export const EmailLogQuery = ListQuery.pick({ page: true, perPage: true }).extend({
  /** Only entries with this status. */
  status: EmailStatus.optional()
})

/** Why an address is blocked (decision 0010 point 29). */
export const SuppressionReason = z.enum(['hard', 'soft', 'complaint', 'manual'])
export type SuppressionReason = z.infer<typeof SuppressionReason>

/** One blocked address, for the Email screen's Blocked addresses card. */
export interface EmailSuppression {
  id: string
  address: string
  reason: SuppressionReason
  source: 'brevo' | 'smtp' | 'admin'
  /** When it began, and the last event. */
  since: string
  lastAt: string
  /** Until when a soft bounce blocks it; null for the others (until an admin unblocks it). */
  until: string | null
}

export const EmailSuppressionQuery = ListQuery.pick({ page: true, perPage: true })

/** What `sendEmail` did (decision 0010 point 29): who it went to, and who was skipped because the address is blocked. */
export interface SendEmailResult {
  sent: string[]
  suppressed: string[]
  /** Not sent: the instance reached its emails-per-day limit (decision 0002 point 17); logged as `limited`. */
  limited: boolean
}

export const BlockEmailAddressInput = z.strictObject({ address: z.email().max(254) })
export type BlockEmailAddressInput = z.infer<typeof BlockEmailAddressInput>
