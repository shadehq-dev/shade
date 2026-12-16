import * as z from 'zod'

/*
 * The audit record's browser-safe names (decision 0019 point 9): what the audit log's schema entry and the kernel's
 * `recordAudit` share. Server code reaches them through `kernel/events/audit.ts`; this file imports nothing server-side.
 */

/**
 * An audit action: `<area>.<verb>` or longer, lowercase with dashes (`collections.pages.publish`,
 * `webhooks.create`). Checked when an entry is recorded, so the action filter stays clean.
 */
export const AuditAction = z.string().max(100).regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/)

/** One entry of the audit log as it is recorded. */
export interface AuditInput {
  /** What happened, usually an Action (`collections.pages.publish`) or an event (`team.login`). */
  action: string
  /** Kind of thing affected: `page`, `user`, `api_token`, `media`, ... */
  targetType: string
  targetId?: string | null
  /** One human-readable line, e.g. `Published "About us"`. */
  summary: string
  /** Extra structured detail (ids, before/after values). Never secrets. */
  meta?: Record<string, unknown>
}
