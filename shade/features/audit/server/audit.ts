import type { DbOrTx } from '../../../platform/db'
import { AuditAction, AuditQuery, type AuditEntry } from '../shared/audit'
import type { Paginated } from '../../../platform/common'
import { and, asc, count, desc, eq, gte, ilike, lt, type SQL } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { parseInput } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { likePattern, pageOf, toIso } from '../../../platform/service-helpers'
import { auditLog } from './audit.sql'
import { SYSTEM_ACTOR_ID } from '../../../platform/actor'

/**
 * Id of the synthetic actor used by CLI scripts (`apps/api/src/console/create-admin.ts`) before any user exists, by
 * core's jobs and by plugins acting as themselves (decision 0055). Kept in the kernel (`platform/actor.ts`).
 * Not a real row, so `recordAudit` stores it as a null actorId with the actor's name.
 */
export { SYSTEM_ACTOR_ID }

export interface AuditInput {
  /** What happened, usually an Action (`collections.pages.publish`) or an event (`users.login`). */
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
  // A malformed action is a bug in the caller: fail loudly instead of writing an entry no filter finds.
  if (!AuditAction.safeParse(entry.action).success) throw new Error(`Invalid audit action "${entry.action}"`)
  await tx.insert(auditLog).values({
    actorId: ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null,
    actorName: ctx.actor?.name ?? null,
    // Told apart by the actor's role, not its name: anyone could be called `plugin:commerce` (decision 0055).
    actorPlugin: ctx.actor?.role === 'plugin' ? ctx.actor.plugin ?? null : null,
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
 * - Validated with `AuditQuery`; filters by actorId, action, targetType/targetId, via, and days (`from`/`to`, UTC);
 *   `search` matches `summary` (ILIKE, wildcards escaped).
 * - Paginated; `total` comes from a count query with the same filters.
 */
export async function listAudit(ctx: ServiceContext, query: z.input<typeof AuditQuery>): Promise<Paginated<AuditEntry>> {
  assertCan(ctx.actor, 'audit.read')
  const parsed = parseInput(AuditQuery, query)
  const log = auditLog
  const filters: SQL[] = []
  if (parsed.actorId) filters.push(eq(log.actorId, parsed.actorId))
  if (parsed.action) filters.push(eq(log.action, parsed.action))
  if (parsed.targetType) filters.push(eq(log.targetType, parsed.targetType))
  if (parsed.targetId) filters.push(eq(log.targetId, parsed.targetId))
  if (parsed.via) filters.push(eq(log.via, parsed.via))
  if (parsed.search) filters.push(ilike(log.summary, likePattern(parsed.search)))
  if (parsed.from) filters.push(gte(log.createdAt, new Date(`${parsed.from}T00:00:00Z`)))
  if (parsed.to) filters.push(lt(log.createdAt, new Date(new Date(`${parsed.to}T00:00:00Z`).getTime() + 86_400_000)))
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
    actorPlugin: row.actorPlugin,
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

/** The actions recorded so far, A–Z: what the audit screen's action filter offers. Permission: `audit.read`. */
export async function listAuditActions(ctx: ServiceContext): Promise<string[]> {
  assertCan(ctx.actor, 'audit.read')
  const rows = await ctx.db.selectDistinct({ action: auditLog.action }).from(auditLog).orderBy(asc(auditLog.action))
  return rows.map(row => row.action)
}
