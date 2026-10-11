import { tables, type DbOrTx } from '../../../platform/db'
import { AuditQuery, type AuditEntry } from '../shared/audit'
import type { Paginated } from '../../../platform/common'
import { and, asc, count, desc, eq, ilike, type SQL } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { parseInput } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { likePattern, pageOf, toIso } from '../../../platform/service-helpers'

/**
 * Id of the synthetic actor used by CLI scripts (`scripts/create-admin.ts`) before any user exists.
 * Not a real row, so `recordAudit` stores it as a null actorId with the actor's name.
 */
export const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000'

export interface AuditInput {
  /** What happened, usually an Action (`pages.publish`) or an event (`users.login`). */
  action: string
  /** Kind of thing affected: `page`, `user`, `api_token`, `media`, ... */
  targetType: string
  targetId?: string | null
  /** One human-readable line, e.g. `Published "About us"`. */
  summary: string
  /** Extra structured detail (ids, before/after values). Never secrets. */
  meta?: Record<string, unknown>
}

/**
 * Appends one entry to the audit log. Call it inside the service's transaction (`tx`)
 * so the entry is only written when the change commits.
 */
export async function recordAudit(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'actor' | 'via'>,
  entry: AuditInput
): Promise<void> {
  await tx.insert(tables.auditLog).values({
    actorId: ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null,
    actorName: ctx.actor?.name ?? null,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    summary: entry.summary,
    meta: entry.meta ?? null,
    via: ctx.via
  })
}

/**
 * Lists audit entries, newest first (oldest first with `order: 'asc'`).
 *
 * - Permission: `audit.read`.
 * - Validated with `AuditQuery`; filters by actorId, action, targetType/targetId, via;
 *   `search` matches `summary` (ILIKE, wildcards escaped).
 * - Paginated; `total` comes from a count query with the same filters.
 */
export async function listAudit(ctx: ServiceContext, query: z.input<typeof AuditQuery>): Promise<Paginated<AuditEntry>> {
  assertCan(ctx.actor, 'audit.read')
  const parsed = parseInput(AuditQuery, query)
  const log = tables.auditLog
  const filters: SQL[] = []
  if (parsed.actorId) filters.push(eq(log.actorId, parsed.actorId))
  if (parsed.action) filters.push(eq(log.action, parsed.action))
  if (parsed.targetType) filters.push(eq(log.targetType, parsed.targetType))
  if (parsed.targetId) filters.push(eq(log.targetId, parsed.targetId))
  if (parsed.via) filters.push(eq(log.via, parsed.via))
  if (parsed.search) filters.push(ilike(log.summary, likePattern(parsed.search)))
  const where = filters.length ? and(...filters) : undefined
  const direction = parsed.order === 'asc' ? asc : desc
  const { limit, offset } = pageOf(parsed)

  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(log).where(where).orderBy(direction(log.createdAt), direction(log.id)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(log).where(where)
  ])
  const items: AuditEntry[] = rows.map(row => ({
    id: row.id,
    actorId: row.actorId,
    actorName: row.actorName,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    summary: row.summary,
    meta: row.meta,
    via: row.via,
    createdAt: toIso(row.createdAt)
  }))
  return { items, total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}
