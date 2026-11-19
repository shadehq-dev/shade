import { registerCoreSchedule } from '../../../kernel/schedules/registry.ts'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import { and, asc, desc, eq, inArray, lt, lte, or, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { withDb, type ServiceContext } from '../../../kernel/context.ts'
import { conflict, isShadeError, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { reasonOf } from './failure-reason.ts'
import { assertCan, assertSignedIn } from '../../../kernel/permissions.ts'
import type { Action } from '../../../kernel/actions.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { assertMayChangeEntry, getEntry, lockLatestVersion, publishEntry, unpublishEntry } from '../../entries/server/index.ts'
import { getCollection } from '../../entries/shared/index.ts'
import { zonedInstant } from '../../../kernel/time.ts'
import { getRelease, lockOpen, publishRelease } from './releases.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { CreateScheduleInput, ScheduleQuery, type Schedule, type ScheduleAction, type ScheduleStatus, type ScheduleTarget } from '../shared/scheduled-publications.ts'
import { actorOf, teamMemberNames, teamMembersOf } from '../../team/server/index.ts'
import { scheduledPublications } from './scheduled-publications.sql.ts'
import './kept-data.ts'
import type { Database } from '../../../kernel/db/index.ts'
import type { BackgroundSchedule } from '../../../kernel/plugins/loader.ts'

/*
 * Scheduled publishing (decision 0012): publish or unpublish a page or entry at a time in the site's time zone. The
 * core job (`scheduledPublishSchedule`) runs what is due every minute, as the editor who scheduled it.
 */

type Row = typeof scheduledPublications.$inferSelect

const YEAR_MS = 366 * 24 * 60 * 60_000
const NOTE = 'Scheduled'
/** A schedule `running` this long was left by a run that stopped (a crash, a lost lease): it is due again. Well beyond a publish. */
export const RUNNING_GIVES_UP_MS = 10 * 60_000

const actionFor = (target: ScheduleTarget, verb: 'publish' | 'read'): Action => {
  if (target.type === 'release') return verb === 'read' ? 'releases.read' : 'releases.manage'
  return `collections.${target.collection}.${verb}` as Action
}

const targetOf = (row: Pick<Row, 'targetType' | 'collection' | 'targetId'>): ScheduleTarget => {
  if (row.targetType === 'release') return { type: 'release', id: row.targetId }
  return { type: 'entry', collection: row.collection, id: row.targetId }
}

const where = (target: ScheduleTarget) => and(
  eq(scheduledPublications.targetType, target.type),
  eq(scheduledPublications.collection, target.type === 'entry' ? target.collection : ''),
  eq(scheduledPublications.targetId, target.id)
)

/** Permission to publish it, and that it exists (entries: of a collection with drafts; releases: still open). */
/** Checks what is scheduled; returns the version a publish of a page or entry puts live (its latest now). */
async function checkTarget(ctx: ServiceContext, target: ScheduleTarget, action: ScheduleAction): Promise<string | null> {
  if (target.type === 'release') {
    assertCan(ctx.actor, 'releases.manage')
    if (action !== 'publish') throw validation({ key: 'publishing.errors.releaseOnlyPublish' }, 'A release can only be scheduled to publish')
    const release = await getRelease(ctx, target.id)
    if (release.status !== 'open') throw conflict({ key: 'publishing.errors.releasePublished' }, 'This release is already published')
    return null
  }
  const collection = getCollection(target.collection)
  if (!collection) throw notFound({ key: 'publishing.errors.collectionNotFound' }, 'Collection not found')
  if (collection.drafts === false) throw validation({ key: 'publishing.errors.liveNoSchedule' }, 'Entries of this collection are live when saved: there is nothing to schedule')
  assertCan(ctx.actor, actionFor(target, 'publish'))
  // Scheduling is publishing: within the actor's entry limit (decision 0006 point 17).
  await assertMayChangeEntry(ctx, target.collection, target.id, 'publish')
  const entry = await getEntry(ctx, target.collection, target.id)
  if (action !== 'publish') return null
  if (!entry.meta.latestVersionId) throw validation({ key: 'common.errors.nothingToPublish' }, 'Nothing to publish yet: save first')
  return entry.meta.latestVersionId
}

/** An entry gone since it was scheduled: its schedule may still be canceled. */
const goneIsFine = (error: unknown) => {
  if (!isShadeError(error) || error.code !== 'NOT_FOUND') throw error
}

async function namesOf(ctx: ServiceContext, rows: readonly Row[]): Promise<Map<string, string>> {
  return teamMemberNames(ctx.db, rows.map(row => row.createdBy))
}

/** `latest`: the item's latest version now, when known (one item's list), to say whether it was edited since. */
function scheduleOf(row: Row, timeZone: string, names: ReadonlyMap<string, string>, latest?: string | null): Schedule {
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
    error: row.error,
    versionId: row.versionId,
    hasNewerEdits: !!row.versionId && latest !== undefined && latest !== row.versionId
  }
}

/**
 * Schedules a publish or unpublish (decision 0012).
 * - Permission: the publish permission of the page or entry (`collections.<slug>.publish`);
 *   NOT_FOUND when it does not exist; VALIDATION for a collection without drafts.
 * - The date and time are in the site's time zone; VALIDATION unless they lie in the future, at most a year ahead.
 * - Replaces a pending schedule of the same action for the same item (canceled, "Replaced").
 * - A publish keeps the latest version now: that is what goes live (decision 0012); edits
 *   made later wait for a new schedule or a publish. VALIDATION when nothing was saved yet; CONFLICT when it was
 *   saved again while it was being scheduled (the version is read again with the entry's row locked).
 * - Audit `publishing.schedule`.
 */
export async function createSchedule(ctx: ServiceContext, input: z.input<typeof CreateScheduleInput>): Promise<Schedule> {
  const { target, action, date, time } = parseInput(CreateScheduleInput, input)
  const versionId = await checkTarget(ctx, target, action)
  const { timeZone } = await readSiteSettings(ctx.db)
  const runAt = zonedInstant(date, time, timeZone)
  const now = Date.now()
  if (runAt.getTime() <= now) throw validation({ key: 'publishing.errors.timeInFuture' }, 'Choose a time in the future', [{ path: 'time', message: 'This time has passed', key: 'publishing.errors.timePassed' }])
  if (runAt.getTime() > now + YEAR_MS) throw validation({ key: 'publishing.errors.timeWithinYear' }, 'Choose a time within a year', [{ path: 'date', message: 'At most a year ahead', key: 'publishing.errors.atMostAYear' }])

  const row = await ctx.db.transaction(async (tx) => {
    // Kept only while it is still the latest, the entry's row held until the schedule is in (`lockLatestVersion`).
    if (versionId && target.type === 'entry' && await lockLatestVersion(tx, target.collection, target.id) !== versionId) throw conflict({ key: 'publishing.errors.savedAgain' }, 'This was saved again just now: try again')
    // A release still open, held until the schedule is in: a delete waits and then cancels it, a publish meanwhile is refused.
    if (target.type === 'release') await lockOpen(tx, target.id)
    await tx.update(scheduledPublications)
      .set({ status: 'canceled', error: 'Replaced by a new schedule', ranAt: new Date() })
      .where(and(where(target), eq(scheduledPublications.action, action), eq(scheduledPublications.status, 'pending')))
    const [created] = await tx.insert(scheduledPublications).values({
      targetType: target.type,
      collection: target.type === 'entry' ? target.collection : '',
      targetId: target.id,
      action,
      versionId,
      runAt,
      createdBy: teamMemberIdOf(ctx)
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
  const t = scheduledPublications
  // One statement, so one snapshot: a schedule that runs meanwhile is listed once, as pending or as it ran, never as both.
  const recent = ctx.db.select({ id: t.id }).from(t).where(and(where(target), sql`${t.status} <> 'pending'`)).orderBy(desc(t.ranAt)).limit(10)
  const found = await ctx.db.select().from(t).where(and(where(target), or(eq(t.status, 'pending'), inArray(t.id, recent))))
  const pending = found.filter(row => row.status === 'pending').sort((a, b) => a.runAt.getTime() - b.runAt.getTime())
  const past = found.filter(row => row.status !== 'pending').sort((a, b) => (b.ranAt?.getTime() ?? 0) - (a.ranAt?.getTime() ?? 0))
  const { timeZone } = await readSiteSettings(ctx.db)
  const rows = [...pending, ...past]
  const names = await namesOf(ctx, rows)
  const latest = target.type === 'entry' ? await getEntry(ctx, target.collection, target.id).then(entry => entry.meta.latestVersionId, () => null) : undefined
  return rows.map(row => scheduleOf(row, timeZone, names, row.status === 'pending' ? latest : undefined))
}

/**
 * Cancels a pending schedule. Permission: the publish permission of its page or entry. NOT_FOUND; CONFLICT when it
 * already ran or was canceled. Audit `publishing.unschedule`.
 */
export async function cancelSchedule(ctx: ServiceContext, id: string): Promise<Schedule> {
  // Nobody signed in is refused before the schedule is looked up (decision 0019).
  assertSignedIn(ctx.actor)
  const t = scheduledPublications
  const key = normalizeUuid(id)
  const [row] = key ? await ctx.db.select().from(t).where(eq(t.id, key)) : []
  if (!row) throw notFound({ key: 'publishing.errors.scheduleNotFound' }, 'Schedule not found')
  const target = targetOf(row)
  assertCan(ctx.actor, actionFor(target, 'publish'))
  if (target.type === 'entry') await assertMayChangeEntry(ctx, target.collection, target.id, 'publish').catch(goneIsFine)
  if (row.status !== 'pending') throw conflict({ key: 'publishing.errors.scheduleDone' }, 'This schedule already ran or was canceled')
  const updated = await ctx.db.transaction(async (tx) => {
    const [changed] = await tx.update(t).set({ status: 'canceled', error: 'Canceled', ranAt: new Date() }).where(and(eq(t.id, id), eq(t.status, 'pending'))).returning()
    if (!changed) throw conflict({ key: 'publishing.errors.scheduleDone' }, 'This schedule already ran or was canceled')
    await recordAudit(tx, ctx, { action: 'publishing.unschedule', targetType: target.type, targetId: target.id, summary: `Canceled the scheduled ${row.action}`, meta: { scheduleId: id } })
    return changed
  })
  const { timeZone } = await readSiteSettings(ctx.db)
  return scheduleOf(updated, timeZone, await namesOf(ctx, [updated]))
}

/**
 * Runs the schedules that are due (`now` or earlier), oldest first, at most 50 a run. Each runs as the editor who
 * scheduled it, with their permissions now: a deactivated editor, or one who lost the permission, makes it fail.
 * Done, failed (with the reason) or canceled (the page or entry no longer exists) is recorded on the schedule.
 * Each is claimed first (`pending` → `running`, in one conditional update), and only the run that got it runs it, so
 * two runs at once, or one after a lost lease, publish once. A schedule left `running` by a run that stopped is due
 * again after `RUNNING_GIVES_UP_MS`; its outcome is recorded only while it is still in the claim this run made.
 * Returns how many ran.
 */
export async function runDueSchedules(ctx: ServiceContext, now = new Date()): Promise<number> {
  const t = scheduledPublications
  const givenUp = new Date(now.getTime() - RUNNING_GIVES_UP_MS)
  const dueNow = and(lte(t.runAt, now), or(eq(t.status, 'pending'), and(eq(t.status, 'running'), lt(t.claimedAt, givenUp))))
  const found = await ctx.db.select().from(t).where(dueNow).orderBy(asc(t.runAt)).limit(50)
  let ran = 0
  for (const candidate of found) {
    // Claimed before it runs: whoever gets the row runs it, any other run (or a crashed one's retry) skips it.
    const [row] = await ctx.db.update(t).set({ status: 'running', claimedAt: now })
      .where(and(eq(t.id, candidate.id), or(eq(t.status, 'pending'), and(eq(t.status, 'running'), lt(t.claimedAt, givenUp)))))
      .returning()
    if (!row) continue
    ran++
    const target = targetOf(row)
    let status: ScheduleStatus = 'done'
    let error: string | null = null
    const user = row.createdBy ? (await teamMembersOf(ctx.db, [row.createdBy])).get(row.createdBy) : undefined
    if (!user?.active) {
      status = 'failed'
      error = 'The editor who scheduled this is no longer active'
    } else {
      // Without spreading: the context's lazy parts (files, rebuild) stay lazy. With their custom role as it is now.
      const as = Object.create(ctx, { actor: { value: actorOf(user) }, via: { value: 'cli' } }) as ServiceContext
      try {
        if (target.type === 'release') {
          await publishRelease(as, target.id, { note: NOTE })
        } else if (row.action === 'publish') {
          // The version kept when it was scheduled; older rows have none: the latest then.
          await publishEntry(as, target.collection, target.id, { note: NOTE, ...(row.versionId ? { versionId: row.versionId } : {}) })
        } else {
          await unpublishEntry(as, target.collection, target.id)
        }
      } catch (cause) {
        const missing = isShadeError(cause) && cause.code === 'NOT_FOUND'
        status = missing ? 'canceled' : 'failed'
        error = missing ? (target.type === 'release' ? 'The release no longer exists' : 'The page or entry no longer exists') : reasonOf(cause)
      }
    }
    await ctx.db.update(t).set({ status, error, ranAt: new Date() }).where(and(eq(t.id, row.id), eq(t.status, 'running'), eq(t.claimedAt, row.claimedAt!)))
  }
  return ran
}

/**
 * The core job that runs due schedules (the worker container role, on the schedule's lease). It runs them on `db` (the
 * API's own pool), not on the scheduler's transaction for the run: each publish commits by itself, so a
 * later schedule's publish prechecks (the website's accessibility check, which may wait for a worker for up to 30
 * seconds) never run inside a transaction that still holds an earlier publish's row locks (decision 0013).
 */
export function scheduledPublishSchedule(db: Database): BackgroundSchedule {
  return {
    name: 'publishing.schedules',
    intervalMs: 60_000,
    run: async (ctx: ServiceContext): Promise<void> => {
      await runDueSchedules(withDb(ctx, db))
    }
  }
}

// The worker runs it with core's other schedules, on the API's own pool (`coreSchedules`).
registerCoreSchedule(({ db }) => scheduledPublishSchedule(db))
