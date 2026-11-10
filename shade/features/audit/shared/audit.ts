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
