import { AUDIT_TOTAL_CAP, AuditQuery, type AuditEntry } from '../shared/audit.ts'
import type { Paginated } from '../../../../kernel/common.ts'
import { and, asc, count, desc, eq, gte, ilike, lt, sql, type SQL } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { parseInput } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { likePattern, pageOf, toIso } from '../../../../kernel/service-helpers.ts'
import { auditLog } from './audit.sql.ts'
import { SYSTEM_ACTOR_ID, teamMemberIdOf } from '../../../../kernel/actor.ts'
import { AUDIT_RECORD, subscribe, type AuditRecord } from '../../../../kernel/events/index.ts'
import { db } from './data.ts'
import { subscribeRefusals } from './refusals.ts'

/**
 * Id of the synthetic actor used by CLI scripts (`apps/api/src/console/create-admin.ts`) before any user exists, by
 * core's jobs and by modules acting as themselves (decision 0011). Kept in the kernel (`kernel/actor.ts`).
 * Not a real row, so the audit log stores it as a null actorId with the actor's name.
 */
export { SYSTEM_ACTOR_ID }

/**
 * The audit module's in-transaction subscription (decision 0019 point 9, amending decision 0014 points 4 and 7): the
 * kernel's `recordAudit` emits an audit record on the bus, and this subscriber writes it to `audit_log` in the
 * transaction of the change it records, before the change returns and before any durable delivery is written, so no
 * change commits without its entry. Only the kernel's `IN_TRANSACTION_SUBSCRIBERS` may register one, and `audit` is
 * on it; without this subscriber the kernel refuses the record (it throws), never drops it. Registered at import,
 * and again by a test that unsubscribed it.
 */
export function subscribeAudit(): void {
  subscribe(AUDIT_RECORD, 'audit', async (ctx, record) => {
    const { entry, actor, via } = record.data as AuditRecord
    await db(ctx).insert(auditLog).values({
      actorId: teamMemberIdOf({ actor }),
      actorName: actor?.name ?? null,
      // Told apart by the actor's role, not its name: anyone could be called `package:commerce` (decision 0011).
      actorModule: actor?.role === 'package' ? actor.plugin ?? null : null,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId ?? null,
      summary: entry.summary,
      meta: entry.meta ?? null,
      via
    })
  }, { delivery: 'transaction' })
}

subscribeAudit()
// The refusal's audit entry (decision 0018 point 6, RS4d): the kernel's `recordRefusal` emits `kernel.refusal.recorded`,
// and the refusal subscriber records it here. Registered beside the audit record's subscriber, so a test that
// unsubscribed either puts it back.
subscribeRefusals()

// Since RS4c the kernel's `recordAudit` and `recordAuditAlone` are imported from the kernel
// (`kernel/events/index.ts`), not through this door: the audit module is the record's only writer, its
// in-transaction subscriber, and no other part reaches this file (the architecture test refuses it).

/**
 * Lists audit entries, newest first (oldest first with `order: 'asc'`).
 *
 * - Permission: `audit.read`.
 * - Validated with `AuditQuery`; filters by actorId, action, targetType/targetId, via, and days (`from`/`to`, UTC);
 *   `search` matches `summary` (ILIKE, wildcards escaped).
 * - Paginated; `total` comes from a capped count with the same filters: exact up to `AUDIT_TOTAL_CAP`, the cap beyond
 *   (the screen reads it as "1,000+"; the export counts exactly), so no page pays a full count of a large log.
 */
export async function listAudit(ctx: ServiceContext, query: z.input<typeof AuditQuery>): Promise<Paginated<AuditEntry>> {
  assertCan(ctx.actor, 'audit.read')
  const parsed = parseInput(AuditQuery, query)
  const log = auditLog
  const where = screenFilter(parsed)
  const direction = parsed.order === 'asc' ? asc : desc
  const { limit, offset } = pageOf(parsed)

  // The count stops at the cap plus one row, so a large log is not counted whole on every page.
  const capped = db(ctx).select({ one: sql`1` }).from(log).where(where).limit(AUDIT_TOTAL_CAP + 1).as('capped')
  const [rows, [counted]] = await Promise.all([
    db(ctx).select().from(log).where(where).orderBy(direction(log.createdAt), direction(log.id)).limit(limit).offset(offset),
    db(ctx).select({ value: count() }).from(capped)
  ])
  return { items: rows.map(toAuditEntry), total: Math.min(counted?.value ?? 0, AUDIT_TOTAL_CAP), page: parsed.page, perPage: parsed.perPage }
}

/** The audit screen's filters (decision 0018 point 12.2: an export takes the same ones). */
export type ScreenFilters = Pick<AuditQuery, 'actorId' | 'action' | 'targetType' | 'targetId' | 'via' | 'search' | 'from' | 'to'>

/** The screen's filters as a condition: `from` and `to` are whole days in UTC, both inclusive. */
export function screenFilter(parsed: ScreenFilters): SQL | undefined {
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
  return filters.length ? and(...filters) : undefined
}

/** A row as `GET /api/audit` gives it. */
export function toAuditEntry(row: typeof auditLog.$inferSelect): AuditEntry {
  return {
    id: row.id,
    actorId: row.actorId,
    actorName: row.actorName,
    actorModule: row.actorModule,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    summary: row.summary,
    meta: row.meta,
    via: row.via,
    createdAt: toIso(row.createdAt)
  }
}

/**
 * The actions recorded so far, A–Z: what the audit screen's action filter offers. Permission: `audit.read`.
 * A skip-scan over the action index (a recursive CTE, one index step per distinct action): the log is never scanned
 * whole, whatever its size.
 */
export async function listAuditActions(ctx: ServiceContext): Promise<string[]> {
  assertCan(ctx.actor, 'audit.read')
  const rows = await db(ctx).execute(sql`
    WITH RECURSIVE scan AS (
      (SELECT ${auditLog.action} AS action FROM ${auditLog} ORDER BY ${auditLog.action} LIMIT 1)
      UNION ALL
      SELECT (SELECT ${auditLog.action} FROM ${auditLog} WHERE ${auditLog.action} > scan.action ORDER BY ${auditLog.action} LIMIT 1)
      FROM scan WHERE scan.action IS NOT NULL
    )
    SELECT DISTINCT action FROM scan WHERE action IS NOT NULL ORDER BY action
  `) as unknown as { action: string }[]
  return rows.map(row => row.action)
}
