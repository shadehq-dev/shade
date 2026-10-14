import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { conflict, isShadeError, notFound, parseInput, validation } from '../../../platform/errors'
import { assertCan, can } from '../../../platform/permissions'
import type { Action } from '../../../platform/actions'
import { recordAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { getEntry, publishEntry, unpublishEntry } from '../../entries/server/collections'
import { getCollection } from '../../entries/shared'
import { getPage, publishPage, unpublishPage } from '../../pages/server/pages'
import { zonedInstant } from '../../scheduling/server/time'
import { getRelease, publishRelease } from './releases'
import { readSiteSettings } from '../../settings/server/settings'
import { actorOf } from '../../users/server/users'
import { CreateScheduleInput, ScheduleQuery, type Schedule, type ScheduleAction, type ScheduleStatus, type ScheduleTarget } from '../shared/schedules'

/*
 * Scheduled publishing (decision 0035): publish or unpublish a page or entry at a time in the site's time zone. The
 * core job (`SCHEDULES_JOB`) runs what is due every minute, as the editor who scheduled it.
 */

type Row = typeof tables.scheduledPublications.$inferSelect

const YEAR_MS = 366 * 24 * 60 * 60_000
const NOTE = 'Scheduled'

const userIdOf = (ctx: ServiceContext) => (ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null)

const actionFor = (target: ScheduleTarget, verb: 'publish' | 'read'): Action => {
  if (target.type === 'release') return verb === 'read' ? 'releases.read' : 'releases.manage'
  return (target.type === 'page' ? `pages.${verb}` : `collections.${target.collection}.${verb}`) as Action
}

const targetOf = (row: Pick<Row, 'targetType' | 'collection' | 'targetId'>): ScheduleTarget => {
  if (row.targetType === 'entry') return { type: 'entry', collection: row.collection, id: row.targetId }
  return { type: row.targetType === 'release' ? 'release' : 'page', id: row.targetId }
}

const where = (target: ScheduleTarget) => and(
  eq(tables.scheduledPublications.targetType, target.type),
  eq(tables.scheduledPublications.collection, target.type === 'entry' ? target.collection : ''),
  eq(tables.scheduledPublications.targetId, target.id)
)

/** Permission to publish it, and that it exists (entries: of a collection with drafts; releases: still open). */
async function checkTarget(ctx: ServiceContext, target: ScheduleTarget, action: ScheduleAction): Promise<void> {
  if (target.type === 'release') {
    assertCan(ctx.actor, 'releases.manage')
    if (action !== 'publish') throw validation('A release can only be scheduled to publish')
    const release = await getRelease(ctx, target.id)
    if (release.status !== 'open') throw conflict('This release is already published')
    return
  }
  if (target.type === 'page') {
    assertCan(ctx.actor, 'pages.publish')
    await getPage(ctx, target.id)
    return
  }
  const collection = getCollection(target.collection)
  if (!collection) throw notFound('Collection not found')
  if (collection.drafts === false) throw validation('Entries of this collection are live when saved: there is nothing to schedule')
  assertCan(ctx.actor, actionFor(target, 'publish'))
  await getEntry(ctx, target.collection, target.id)
}

async function namesOf(ctx: ServiceContext, rows: readonly Row[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map(row => row.createdBy).filter((id): id is string => !!id))]
  if (!ids.length) return new Map()
  const users = await ctx.db.select({ id: tables.users.id, name: tables.users.name }).from(tables.users).where(inArray(tables.users.id, ids))
  return new Map(users.map(user => [user.id, user.name]))
}

function scheduleOf(row: Row, timeZone: string, names: ReadonlyMap<string, string>): Schedule {
  return {
    id: row.id,
    target: targetOf(row),
    action: row.action as ScheduleAction,
    runAt: row.runAt.toISOString(),
    timeZone,
    status: row.status as ScheduleStatus,
    createdBy: row.createdBy ? { id: row.createdBy, name: names.get(row.createdBy) ?? '' } : null,
    createdAt: row.createdAt.toISOString(),
    ranAt: row.ranAt?.toISOString() ?? null,
    error: row.error
  }
}

/**
 * Schedules a publish or unpublish (decision 0035).
 * - Permission: the publish permission of the page or entry (`pages.publish`, `collections.<slug>.publish`);
 *   NOT_FOUND when it does not exist; VALIDATION for a collection without drafts.
 * - The date and time are in the site's time zone; VALIDATION unless they lie in the future, at most a year ahead.
 * - Replaces a pending schedule of the same action for the same item (canceled, "Replaced").
 * - Audit `publishing.schedule`.
 */
export async function createSchedule(ctx: ServiceContext, input: z.input<typeof CreateScheduleInput>): Promise<Schedule> {
  const { target, action, date, time } = parseInput(CreateScheduleInput, input)
  await checkTarget(ctx, target, action)
  const { timeZone } = await readSiteSettings(ctx.db)
  const runAt = zonedInstant(date, time, timeZone)
  const now = Date.now()
  if (runAt.getTime() <= now) throw validation('Choose a time in the future', [{ path: 'time', message: 'This time has passed' }])
  if (runAt.getTime() > now + YEAR_MS) throw validation('Choose a time within a year', [{ path: 'date', message: 'At most a year ahead' }])

  const row = await ctx.db.transaction(async (tx) => {
    await tx.update(tables.scheduledPublications)
      .set({ status: 'canceled', error: 'Replaced by a new schedule', ranAt: new Date() })
      .where(and(where(target), eq(tables.scheduledPublications.action, action), eq(tables.scheduledPublications.status, 'pending')))
    const [created] = await tx.insert(tables.scheduledPublications).values({
      targetType: target.type,
      collection: target.type === 'entry' ? target.collection : '',
      targetId: target.id,
      action,
      runAt,
      createdBy: userIdOf(ctx)
    }).returning()
    await recordAudit(tx, ctx, {
      action: 'publishing.schedule',
      targetType: target.type,
      targetId: target.id,
      summary: `Scheduled to ${action} on ${date} at ${time} (${timeZone})`,
      meta: { scheduleId: created!.id, action, runAt: runAt.toISOString(), ...(target.type === 'entry' ? { collection: target.collection } : {}) }
    })
    return created!
  })
  return scheduleOf(row, timeZone, await namesOf(ctx, [row]))
}

/** The schedules of one page or entry: pending first, then the last ten that ran. Permission: read it. */
export async function listSchedules(ctx: ServiceContext, query: z.input<typeof ScheduleQuery>): Promise<Schedule[]> {
  const parsed = parseInput(ScheduleQuery, query)
  const target: ScheduleTarget = parsed.type === 'entry' ? { type: 'entry', collection: parsed.collection ?? '', id: parsed.id } : { type: parsed.type, id: parsed.id }
  assertCan(ctx.actor, actionFor(target, 'read'))
  const t = tables.scheduledPublications
  const pending = await ctx.db.select().from(t).where(and(where(target), eq(t.status, 'pending'))).orderBy(asc(t.runAt))
  const past = await ctx.db.select().from(t).where(and(where(target), sql`${t.status} <> 'pending'`)).orderBy(desc(t.ranAt)).limit(10)
  const { timeZone } = await readSiteSettings(ctx.db)
  const rows = [...pending, ...past]
  const names = await namesOf(ctx, rows)
  return rows.map(row => scheduleOf(row, timeZone, names))
}

/** Everything pending, soonest first, as far as the user may read it. Any signed-in user. */
export async function listUpcomingSchedules(ctx: ServiceContext): Promise<Schedule[]> {
  assertCan(ctx.actor, 'pages.read')
  const t = tables.scheduledPublications
  const rows = (await ctx.db.select().from(t).where(eq(t.status, 'pending')).orderBy(asc(t.runAt)).limit(200))
    .filter(row => can(ctx.actor, actionFor(targetOf(row), 'read')))
  const { timeZone } = await readSiteSettings(ctx.db)
  const names = await namesOf(ctx, rows)
  return rows.map(row => scheduleOf(row, timeZone, names))
}

/**
 * Cancels a pending schedule. Permission: the publish permission of its page or entry. NOT_FOUND; CONFLICT when it
 * already ran or was canceled. Audit `publishing.unschedule`.
 */
export async function cancelSchedule(ctx: ServiceContext, id: string): Promise<Schedule> {
  const t = tables.scheduledPublications
  const [row] = await ctx.db.select().from(t).where(eq(t.id, id))
  if (!row) throw notFound('Schedule not found')
  const target = targetOf(row)
  assertCan(ctx.actor, actionFor(target, 'publish'))
  if (row.status !== 'pending') throw conflict('This schedule already ran or was canceled')
  const updated = await ctx.db.transaction(async (tx) => {
    const [changed] = await tx.update(t).set({ status: 'canceled', error: 'Canceled', ranAt: new Date() }).where(and(eq(t.id, id), eq(t.status, 'pending'))).returning()
    if (!changed) throw conflict('This schedule already ran or was canceled')
    await recordAudit(tx, ctx, { action: 'publishing.unschedule', targetType: target.type, targetId: target.id, summary: `Canceled the scheduled ${row.action}`, meta: { scheduleId: id } })
    return changed
  })
  const { timeZone } = await readSiteSettings(ctx.db)
  return scheduleOf(updated, timeZone, await namesOf(ctx, [updated]))
}

/** Why it failed, in one line: the service's message and, for validation, the issues. */
function reasonOf(error: unknown): string {
  if (isShadeError(error)) {
    const issues = error.issues?.map(issue => issue.message).filter(Boolean) ?? []
    return [error.message, ...issues].join(' ').slice(0, 500)
  }
  return 'Publishing failed'
}

/**
 * Runs the schedules that are due (`now` or earlier), oldest first, at most 50 a run. Each runs as the editor who
 * scheduled it, with their permissions now: a deactivated editor, or one who lost the permission, makes it fail.
 * Done, failed (with the reason) or canceled (the page or entry no longer exists) is recorded on the schedule.
 * Returns how many ran.
 */
export async function runDueSchedules(ctx: ServiceContext, now = new Date()): Promise<number> {
  const t = tables.scheduledPublications
  const due = await ctx.db.select().from(t).where(and(eq(t.status, 'pending'), lte(t.runAt, now))).orderBy(asc(t.runAt)).limit(50)
  for (const row of due) {
    const target = targetOf(row)
    let status: ScheduleStatus = 'done'
    let error: string | null = null
    const [user] = row.createdBy
      ? await ctx.db.select({ id: tables.users.id, role: tables.users.role, name: tables.users.name, customRole: tables.users.customRole, active: tables.users.active }).from(tables.users).where(eq(tables.users.id, row.createdBy))
      : []
    if (!user?.active) {
      status = 'failed'
      error = 'The editor who scheduled this is no longer active'
    } else {
      // Without spreading: the context's lazy parts (storage, deploy) stay lazy. With their custom role as it is now.
      const as = Object.create(ctx, { actor: { value: actorOf(user) }, via: { value: 'cli' } }) as ServiceContext
      try {
        if (target.type === 'release') {
          await publishRelease(as, target.id, { note: NOTE })
        } else if (target.type === 'page') {
          if (row.action === 'publish') await publishPage(as, target.id, { note: NOTE })
          else await unpublishPage(as, target.id)
        } else if (row.action === 'publish') {
          await publishEntry(as, target.collection, target.id, { note: NOTE })
        } else {
          await unpublishEntry(as, target.collection, target.id)
        }
      } catch (cause) {
        const missing = isShadeError(cause) && cause.code === 'NOT_FOUND'
        status = missing ? 'canceled' : 'failed'
        error = missing ? (target.type === 'release' ? 'The release no longer exists' : 'The page or entry no longer exists') : reasonOf(cause)
      }
    }
    await ctx.db.update(t).set({ status, error, ranAt: new Date() }).where(and(eq(t.id, row.id), eq(t.status, 'pending')))
  }
  return due.length
}

/** The core job that runs due schedules (admin role, with the jobs' single-runner lock). */
export const SCHEDULES_JOB = {
  name: 'publishing.schedules',
  intervalMs: 60_000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await runDueSchedules(ctx)
  }
}
