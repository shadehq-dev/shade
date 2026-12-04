import { AuditAction, AuditQuery, type AuditEntry } from '../shared/audit.ts'
import type { Paginated } from '../../../kernel/common.ts'
import { and, asc, count, desc, eq, gte, ilike, lt, type SQL } from 'drizzle-orm'
import { PgTransaction } from 'drizzle-orm/pg-core'
import type * as z from 'zod'
import type { ServiceContext } from '../../../kernel/context.ts'
import { parseInput } from '../../../kernel/errors.ts'
import { setModuleSwitchAudit } from '../../../kernel/modules/module-switches.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { likePattern, pageOf, toIso } from '../../../kernel/service-helpers.ts'
import { auditLog } from './audit.sql.ts'
import { SYSTEM_ACTOR_ID, teamMemberIdOf } from '../../../kernel/actor.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'
import { db } from './data.ts'

/**
 * Id of the synthetic actor used by CLI scripts (`apps/api/src/console/create-admin.ts`) before any user exists, by
 * core's jobs and by modules acting as themselves (decision 0011). Kept in the kernel (`kernel/actor.ts`).
 * Not a real row, so `recordAudit` stores it as a null actorId with the actor's name.
 */
export { SYSTEM_ACTOR_ID }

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

/**
 * Appends one entry by `by` to the audit log, in the transaction (`ctx.db`, or `{ db: tx }`) of the change it records, so
 * the entry exists exactly when the change committed. Outside a transaction it is refused, as `emitEvent` is: open one with `inTransaction`
 * (or `db.transaction`) around the change and its entry, also for a read or an export that only records an entry.
 */
export async function recordAudit(
  ctx: DataContext,
  by: Pick<ServiceContext, 'actor' | 'via'>,
  entry: AuditInput
): Promise<void> {
  const tx = db(ctx)
  if (!(tx instanceof PgTransaction)) throw new Error(`The audit entry "${entry.action}" is recorded outside a transaction: record it in the transaction of the change it is about`)
  // A malformed action is a bug in the caller: fail loudly instead of writing an entry no filter finds.
  if (!AuditAction.safeParse(entry.action).success) throw new Error(`Invalid audit action "${entry.action}"`)
  await tx.insert(auditLog).values({
    actorId: teamMemberIdOf(by),
    actorName: by.actor?.name ?? null,
    // Told apart by the actor's role, not its name: anyone could be called `package:commerce` (decision 0011).
    actorModule: by.actor?.role === 'package' ? by.actor.plugin ?? null : null,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    summary: entry.summary,
    meta: entry.meta ?? null,
    via: by.via
  })
}

// The kernel's module switch records a pause through this writer (decision 0019 point 1.3: the kernel names no module).
setModuleSwitchAudit(recordAudit)

/**
 * The one exception to `recordAudit`'s rule: an entry that is the only thing SHADE writes, in a short transaction of its
 * own. For what no SHADE transaction can hold:
 * - a change Better Auth wrote through its own connection (two-factor on or off, one's own password, a passkey, a
 *   sign-out, an address confirmed with the link);
 * - an email that went (an invitation, a password or address link), or a call that was made (a breaker reset in Redis,
 *   a program stopped on its host, a token a provider would not revoke);
 * - a read or an export, where the entry is the only write (a look-up of personal data, a module's data, an update
 *   preview, a content export read in its read-only snapshot);
 * - a refusal, where nothing changed;
 * - the summary of work done in transactions of its own on purpose (a personal data erase kind by kind, cache purges
 *   queued target by target).
 * Never for a change SHADE writes in one transaction: that one's entry goes in it.
 */
export async function recordAuditAlone(ctx: DataContext, by: Pick<ServiceContext, 'actor' | 'via'>, entry: AuditInput): Promise<void> {
  await db(ctx).transaction(tx => recordAudit({ db: tx }, by, entry))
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
  const where = screenFilter(parsed)
  const direction = parsed.order === 'asc' ? asc : desc
  const { limit, offset } = pageOf(parsed)

  const [rows, [total]] = await Promise.all([
    db(ctx).select().from(log).where(where).orderBy(direction(log.createdAt), direction(log.id)).limit(limit).offset(offset),
    db(ctx).select({ value: count() }).from(log).where(where)
  ])
  return { items: rows.map(toAuditEntry), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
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

/** The actions recorded so far, A–Z: what the audit screen's action filter offers. Permission: `audit.read`. */
export async function listAuditActions(ctx: ServiceContext): Promise<string[]> {
  assertCan(ctx.actor, 'audit.read')
  const rows = await db(ctx).selectDistinct({ action: auditLog.action }).from(auditLog).orderBy(asc(auditLog.action))
  return rows.map(row => row.action)
}
