import * as z from 'zod'
import { Via } from '../../../../kernel/actor.ts'
import { Id, ListQuery, Timestamp } from '../../../../kernel/common.ts'

export const AuditEntry = z.object({
  id: Id,
  actorId: Id.nullable(),
  /** Denormalised so entries stay readable after a user is deleted. */
  actorName: z.string().nullable(),
  /**
   * The module that acted as itself (decision 0011): its schedules, its public and user routes, the events it hears
   * (`on`). Null for people, tokens and the system, whatever their name.
   */
  actorModule: z.string().nullable(),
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
 * `webhooks.create`). Checked when an entry is recorded, so the action filter stays clean. Kept in the kernel's
 * browser-safe `kernel/events/shared/audit.ts`, which records the entry; re-exported here for the schema's readers.
 */
export { AuditAction } from '../../../../kernel/events/shared/audit.ts'

/** The most days one export covers (decision 0018 point 12.8). */
export const AUDIT_EXPORT_MAX_DAYS = 366

/**
 * The audit list's `total` is exact up to this many entries and the cap beyond, read as "1,000+": counting exactly
 * costs a full count of the filter on every page, and the export gives exact counts (RS4e, 3 December 2026).
 */
export const AUDIT_TOTAL_CAP = 1000

/** An export's formats (decision 0018 point 12.3): CSV for people and spreadsheets, NDJSON for tools. */
export const AuditExportFormat = z.enum(['csv', 'ndjson'])
export type AuditExportFormat = z.infer<typeof AuditExportFormat>

/**
 * What an export covers (decision 0018 point 12.2): the audit screen's filters, without paging or order, and the days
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

/** What one export takes (decision 0018 point 12): its format and its filters, as the options of the kind `audit`, bound to the ticket. */
export const AuditExportOptions = z.strictObject({ format: AuditExportFormat, query: AuditExportQuery })
export type AuditExportOptions = z.infer<typeof AuditExportOptions>
