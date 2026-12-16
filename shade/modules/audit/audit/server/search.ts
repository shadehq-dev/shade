import { and, count, countDistinct, desc, eq, gt, inArray, like, lt, lte, or, sql, type SQL } from 'drizzle-orm'
import { startsWithPattern } from '../../../../kernel/service-helpers.ts'
import { auditLog } from './audit.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * What other parts ask the audit log (decision 0003, point 20.2): the entries a security alert counts, the ones a
 * person's personal data includes, and the purge of retention. They describe what they look for as data (an
 * `AuditFilter`) and the audit part turns it into its own query, so no other part reads `audit_log`. They take a
 * database and no actor: every caller checked its own permission first.
 */

/** Which entries: the conditions are about the entry's own fields and its `meta` (a path of keys into it). */
export type AuditFilter
  = | { action: string | readonly string[] }
    /** The summary starts with this text (no wildcards: it is matched literally). */
    | { summaryStartsWith: string }
    | { actorId: string }
    /** The entry's target is one of these (the ids a part keeps; none matches nothing). */
    | { targetIdIn: readonly string[] }
    /** The value at the path in `meta`, as text (`true` for a boolean), equals `equals`. */
    | { meta: readonly string[], equals: string | boolean }
    /** The path in `meta` exists. */
    | { meta: readonly string[], present: true }
    | { all: readonly AuditFilter[] }
    | { any: readonly AuditFilter[] }

/** A filter, and the window of time (`after` exclusive, `until` inclusive) the entries were recorded in. */
interface AuditQuery {
  filter?: AuditFilter
  after?: Date
  until?: Date
}

/** What a burst counts different ones of: the target, or the lowercase text at a key of `meta`. */
export type AuditDistinct = 'target' | { lowerMeta: string }

/** The value at a path of `meta`: `->` for every key but the last, `->>` (as text) or `->` for the last. */
function metaAt(path: readonly string[], asText: boolean): SQL {
  const keys = path.map(key => sql`${key}::text`)
  return keys.reduce<SQL>((value, key, index) => sql`${value}${index === keys.length - 1 && asText ? sql`->>` : sql`->`}${key}`, sql`${auditLog.meta}`)
}

function conditionOf(filter: AuditFilter): SQL {
  if ('action' in filter) return typeof filter.action === 'string' ? eq(auditLog.action, filter.action) : inArray(auditLog.action, [...filter.action])
  if ('summaryStartsWith' in filter) return like(auditLog.summary, startsWithPattern(filter.summaryStartsWith))
  if ('actorId' in filter) return eq(auditLog.actorId, filter.actorId)
  if ('targetIdIn' in filter) return filter.targetIdIn.length ? inArray(auditLog.targetId, [...filter.targetIdIn]) : sql`false`
  if ('meta' in filter) return 'present' in filter ? sql`${metaAt(filter.meta, false)} is not null` : sql`${metaAt(filter.meta, true)} = ${String(filter.equals)}`
  const parts = ('all' in filter ? filter.all : filter.any).map(conditionOf)
  return (('all' in filter ? and(...parts) : or(...parts)) ?? sql`true`) as SQL
}

const whereOf = ({ filter, after, until }: AuditQuery) => and(
  filter ? conditionOf(filter) : undefined,
  after ? gt(auditLog.createdAt, after) : undefined,
  until ? lte(auditLog.createdAt, until) : undefined
)

const distinctOf = (by: AuditDistinct) => by === 'target' ? sql`${auditLog.targetId}` : sql`lower(${metaAt([by.lowerMeta], true)})`

/** How many entries match, and how many different `distinctBy` among them (0 without it). */
export async function countAuditEntries(ctx: DataContext, query: AuditQuery, distinctBy?: AuditDistinct): Promise<{ total: number, distinct: number }> {
  const [row] = await db(ctx).select({ total: count(), distinct: distinctBy ? countDistinct(distinctOf(distinctBy)) : sql<number>`0` }).from(auditLog).where(whereOf(query))
  return { total: row?.total ?? 0, distinct: Number(row?.distinct ?? 0) }
}

/** The newest matching entries, at most `limit`. */
export async function findAuditEntries(ctx: DataContext, query: AuditQuery, limit?: number): Promise<{ action: string, summary: string, actorName: string | null, createdAt: Date }[]> {
  const rows = db(ctx).select({ action: auditLog.action, summary: auditLog.summary, actorName: auditLog.actorName, createdAt: auditLog.createdAt })
    .from(auditLog).where(whereOf(query)).orderBy(desc(auditLog.createdAt))
  return limit === undefined ? rows : rows.limit(limit)
}

/** The different (actor, target) pairs of the matching entries, at most `limit`. */
export async function findAuditSubjects(ctx: DataContext, query: AuditQuery, limit: number): Promise<{ actorId: string | null, targetType: string, targetId: string | null }[]> {
  return db(ctx).selectDistinct({ actorId: auditLog.actorId, targetType: auditLog.targetType, targetId: auditLog.targetId }).from(auditLog).where(whereOf(query)).limit(limit)
}

/** Deletes the entries recorded before `before` (retention's period); returns how many. */
export async function purgeAuditLog(ctx: DataContext, before: Date): Promise<number> {
  return (await db(ctx).delete(auditLog).where(lt(auditLog.createdAt, before)).returning({ id: auditLog.id })).length
}
