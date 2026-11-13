import * as z from 'zod'
import { Via } from '../../../kernel/actor.ts'
import { Id, ListQuery, Timestamp } from '../../../kernel/common.ts'

export const AuditEntry = z.object({
  id: Id,
  actorId: Id.nullable(),
  /** Denormalised so entries stay readable after a user is deleted. */
  actorName: z.string().nullable(),
  /**
   * The plugin that acted as itself (decision 0008): its schedules, its public and user routes, its hooks for another
   * plugin's work. Null for people, tokens and the system, whatever their name.
   */
  actorPlugin: z.string().nullable(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.string().nullable(),
  summary: z.string(),
  meta: z.record(z.string(), z.unknown()).nullable(),
  via: Via,
  createdAt: Timestamp
})
export type AuditEntry = z.infer<typeof AuditEntry>

export const AuditQuery = ListQuery.extend({
  actorId: Id.optional(),
  action: z.string().max(100).optional(),
  targetType: z.string().optional(),
  targetId: z.string().optional(),
  via: Via.optional(),
  /** Entries from this day on (`2026-10-01`, the start of that day UTC). */
  from: z.iso.date().optional(),
  /** Entries up to and including this day. */
  to: z.iso.date().optional()
})
export type AuditQuery = z.infer<typeof AuditQuery>

/**
 * An audit action: `<area>.<verb>` or longer, lowercase with dashes (`collections.pages.publish`, `collections.posts.unpublish`,
 * `forms.submissions.delete`). Checked when an entry is recorded, so the action filter stays clean.
 */
export const AuditAction = z.string().max(100).regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/)

/** The most days one export covers (decision 0019 point 12.8). */
export const AUDIT_EXPORT_MAX_DAYS = 366

/** An export's formats (decision 0019 point 12.3): CSV for people and spreadsheets, NDJSON for tools. */
export const AuditExportFormat = z.enum(['csv', 'ndjson'])
export type AuditExportFormat = z.infer<typeof AuditExportFormat>

/**
 * What an export covers (decision 0019 point 12.2): the audit screen's filters, without paging or order, and the days
 * required, at most `AUDIT_EXPORT_MAX_DAYS` of them, `from` not after `to`.
 */
export const AuditExportQuery = z.strictObject({
  actorId: Id.optional(),
  action: z.string().max(100).optional(),
  targetType: z.string().max(100).optional(),
  targetId: z.string().max(200).optional(),
  via: Via.optional(),
  search: z.string().trim().max(200).optional(),
  from: z.iso.date(),
  to: z.iso.date()
}).superRefine(({ from, to }, issue) => {
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1
  if (days < 1) issue.addIssue({ code: 'custom', path: ['to'], message: 'The last day comes before the first', params: { key: 'audit.export.errors.daysOrder' } })
  else if (days > AUDIT_EXPORT_MAX_DAYS) issue.addIssue({ code: 'custom', path: ['to'], message: 'An export covers at most 366 days', params: { key: 'audit.export.errors.tooManyDays' } })
})
export type AuditExportQuery = z.infer<typeof AuditExportQuery>

/** `POST /api/audit/export/confirm`: signing in again (decision 0019 point 12.5) for one export, its format and its filters. */
export const ConfirmAuditExportInput = z.strictObject({
  password: z.string().min(1).max(256),
  /** A TOTP or backup code. */
  code: z.string().trim().min(1).max(40).optional(),
  /** A passkey assertion as the browser gives it. */
  passkey: z.record(z.string(), z.unknown()).optional(),
  format: AuditExportFormat,
  query: AuditExportQuery
})
export type ConfirmAuditExportInput = z.infer<typeof ConfirmAuditExportInput>

/** `POST /api/audit/export`: the ticket the confirmation gave. */
export const AuditExportInput = z.strictObject({ ticket: z.string().min(1).max(200) })
export type AuditExportInput = z.infer<typeof AuditExportInput>

/** `GET /api/audit/export/factors`: the admin's second factors, whether email is set up, and the first day the log still holds (null when empty). */
/** What an export holds, as audited and emailed: the dialog shows it while the browser saves the file. */
export interface AuditExportResult {
  filename: string
  entries: number
  bytes: number
  sha256: string
}

export interface AuditExportFactors {
  twoFactor: boolean
  passkey: boolean
  email: boolean
  earliest: string | null
}
