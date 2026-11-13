import type { ScheduleRun } from '../../../kernel/schedules/scheduler.ts'
import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { notFound } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import type { PluginHealthCheck, ShadePlugin } from '../../../kernel/plugins/define.ts'
import { installedPlugins, type BackgroundSchedule } from '../../../kernel/plugins/loader.ts'
import { pluginKey } from '../../../kernel/plugins/names.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import type { Cache } from '../../../kernel/ports.ts'
import { pluginErrorCount, raiseAlert, scrub } from '../../errors/server/index.ts'
import { failedDeliveriesOf } from '../../forms/server/index.ts'
import { failedJobsOf } from '../../queue/server/index.ts'
import { failedWebhooksOf } from '../../webhooks/server/index.ts'
import type { HealthCheckOutcome, HealthProblem, PluginHealth } from '../shared/health.ts'
import { pluginHealthChecks } from './health.sql.ts'
import { processHealthOf } from './process-status.ts'

/*
 * Each plugin's health (decision 0010 point 23; plugin platform design §4.9): measured by SHADE from what core
 * observes, the same for trusted and untrusted plugins, beside the plugin's own optional `health` check. Not a
 * capability, and never reported by the plugin about itself.
 *
 * - Measured: its processes on the current workers (failed or in backoff is unhealthy), how its schedules' last runs
 *   ended (a failed last run is unhealthy; kept in Redis by the worker's scheduler, `recordScheduleRun`), and the
 *   errors SHADE recorded for it in this hour and the hour before (10 or more is unhealthy), and the form submissions it
 *   was not given after all their tries (any is unhealthy until an admin sends them again: a job that gave up shows
 *   where it belongs, and counts here; decision 0010 point 19), and likewise its webhook events that did not get
 *   through (point 20).
 * - Its own check: called every 5 minutes on the worker as the plugin's own actor, with a 10-second limit; no answer in
 *   time counts as unhealthy, as does one that throws. The last answer is kept in `plugin_health_checks`. An untrusted
 *   plugin's goes through the sandbox (`untrustedPluginOf` gives it one when its package says `health: true`).
 * - The same round raises the `plugin-health` alert when a plugin has been unhealthy for 10 minutes, once per stretch.
 */

/** How often the worker calls each `health` check, and how long one may take. */
export const HEALTH_CHECK_INTERVAL_MS = 5 * 60_000
export const HEALTH_CHECK_TIMEOUT_MS = 10_000
/** This many errors in this hour and the hour before make a plugin unhealthy. */
export const PLUGIN_ERRORS_UNHEALTHY = 10
/** How far back a plugin's jobs that gave up count against it (decision 0003 point 8): as long as finished jobs are kept. */
export const FAILED_JOBS_WINDOW_MS = 7 * 86_400_000
/** Unhealthy this long raises the `plugin-health` alert. */
export const PLUGIN_UNHEALTHY_ALERT_MS = 10 * 60_000
/** How long a schedule's last run is remembered in Redis: a weekly schedule's shows between its runs. */
export const SCHEDULE_RUN_KEEP_MS = 8 * 86_400_000
/** How long a plugin's own note, or its check's error, may be as stored. */
export const HEALTH_NOTE_MAX = 200

export const scheduleRunKey = (schedule: string) => `schedule-run:${schedule}`
const unhealthyKey = (plugin: string) => `plugin-unhealthy:${plugin}`

/**
 * Keeps how a schedule's run ended, for its plugin's health: the scheduler's `onRun` on the worker. Core's schedules
 * too (nothing reads theirs yet). Throws when Redis does not answer; the worker logs it.
 */
export async function recordScheduleRun(cache: Cache, schedule: string, run: ScheduleRun): Promise<void> {
  await cache.set(scheduleRunKey(schedule), run, SCHEDULE_RUN_KEEP_MS)
}

/** Measures one plugin. `cache` is the context's; without it (or while Redis does not answer) schedules show no run. */
async function measure(db: DbOrTx, cache: Cache | undefined, plugin: ShadePlugin, now: Date): Promise<PluginHealth> {
  const processes = await processHealthOf(db, plugin.name, now)
  const schedules = await Promise.all((plugin.schedules ?? []).map(async (schedule) => {
    const run = await cache?.get<ScheduleRun>(scheduleRunKey(pluginKey(plugin.name, schedule.name))).catch(() => null)
    return { schedule: schedule.name, lastRun: run ? { ok: run.ok, ...(run.waited ? { waited: true as const } : {}), at: new Date(run.at).toISOString() } : null }
  }))
  const errors = await pluginErrorCount(db, plugin.name, now)
  const failedDeliveries = await failedDeliveriesOf(db, plugin.name)
  const failedWebhooks = await failedWebhooksOf(db, plugin.name)
  const failedJobs = await failedJobsOf(db, plugin.name, new Date(now.getTime() - FAILED_JOBS_WINDOW_MS))
  const [check] = await db.select().from(pluginHealthChecks).where(eq(pluginHealthChecks.plugin, plugin.name))
  const own = check ? { ok: check.ok, outcome: check.outcome as HealthCheckOutcome, note: check.note, checkedAt: check.checkedAt.toISOString() } : null

  const problems: HealthProblem[] = [
    ...processes.flatMap(row => (row.status === 'failed' || row.status === 'backoff' ? [{ kind: 'process' as const, process: row.process, status: row.status }] : [])),
    ...schedules.flatMap(row => (row.lastRun && !row.lastRun.ok ? [{ kind: 'schedule' as const, schedule: row.schedule }] : [])),
    ...(errors >= PLUGIN_ERRORS_UNHEALTHY ? [{ kind: 'errors' as const, count: errors }] : []),
    ...(failedDeliveries ? [{ kind: 'deliveries' as const, count: failedDeliveries }] : []),
    ...(failedWebhooks ? [{ kind: 'webhooks' as const, count: failedWebhooks }] : []),
    ...(failedJobs ? [{ kind: 'jobs' as const, count: failedJobs }] : []),
    ...(own && !own.ok ? [{ kind: 'own-check' as const, outcome: own.outcome }] : [])
  ]
  return {
    plugin: plugin.name,
    healthy: !problems.length,
    problems,
    measured: { processes, schedules, errors, failedDeliveries, failedWebhooks, failedJobs },
    own,
    hasCheck: typeof plugin.health === 'function'
  }
}

/** Every installed plugin's health, or one plugin's (`plugins.read`), in the order of the catalog. */
export async function listPluginHealth(ctx: ServiceContext, plugin?: string, now = new Date()): Promise<PluginHealth[]> {
  assertCan(ctx.actor, 'plugins.read')
  const plugins = installedPlugins().filter(candidate => plugin === undefined || candidate.name === plugin)
  return Promise.all(plugins.map(candidate => measure(ctx.db, ctx.cache, candidate, now)))
}

/** One plugin's health (`plugins.read`); NOT_FOUND for a plugin that is not installed. */
export async function pluginHealth(ctx: ServiceContext, plugin: string, now = new Date()): Promise<PluginHealth> {
  const [health] = await listPluginHealth(ctx, plugin, now)
  if (!health) throw notFound({ key: 'pluginManager.errors.pluginNotFound' }, 'Plugin not found')
  return health
}

/** What a round of health checks needs from the API. */
export interface HealthCheckHost {
  /** The API's own pool: the checks and the measuring run outside the scheduler's transaction. */
  db: DbOrTx
  cache?: Cache
  /** The installed plugins (`installedPlugins`). */
  plugins: () => readonly ShadePlugin[]
  /** Whether a plugin is switched on (`isPluginOn`): only those are checked and measured. */
  isOn?: (plugin: string) => boolean
  /** A context as the plugin's own actor, for its check. */
  contextFor: (plugin: string) => ServiceContext
  /** The system's context, for the alert. */
  system: ServiceContext
  /** How long a check may take (default 10 seconds; tests shorten it). */
  timeoutMs?: number
}

/** Runs one check within its time limit; never throws. */
async function runCheck(check: PluginHealthCheck, ctx: ServiceContext, signal: AbortSignal, timeoutMs: number): Promise<{ ok: boolean, outcome: HealthCheckOutcome, note: string | null }> {
  const limit = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => {
      limit.abort(new Error(`The health check took longer than ${timeoutMs / 1000} seconds`))
      resolve('timeout')
    }, timeoutMs)
  })
  try {
    const answer = await Promise.race([check(ctx, AbortSignal.any([signal, limit.signal])), timedOut])
    if (answer === 'timeout') return { ok: false, outcome: 'timeout', note: null }
    if (!answer || typeof answer !== 'object' || typeof answer.ok !== 'boolean') {
      return { ok: false, outcome: 'failed', note: 'The check answered something other than { ok, note }' }
    }
    return { ok: answer.ok, outcome: 'answered', note: typeof answer.note === 'string' ? scrub(answer.note, HEALTH_NOTE_MAX) || null : null }
  } catch (error) {
    return { ok: false, outcome: 'failed', note: scrub(error instanceof Error ? error.message : String(error), HEALTH_NOTE_MAX) || null }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * A problem in the alert's words (English, as alerts are stored), plain enough for an admin who is not a developer; a
 * plugin's own note is never quoted.
 */
function problemLine(problem: HealthProblem): string {
  switch (problem.kind) {
    case 'process': return problem.status === 'failed' ? `its background work ${problem.process} has stopped (Restart it on the Plugins page)` : `its background work ${problem.process} keeps stopping`
    case 'schedule': return `its task ${problem.schedule}, which runs at set times, failed the last time`
    case 'errors': return `${problem.count} errors in the last two hours (see Errors)`
    case 'webhooks': return `${problem.count} webhook event${problem.count === 1 ? '' : 's'} that did not get through after six tries (send ${problem.count === 1 ? 'it' : 'them'} again under Webhooks)`
    case 'jobs': return `${problem.count} job${problem.count === 1 ? '' : 's'} that gave up after all ${problem.count === 1 ? 'its' : 'their'} tries this week (see Errors)`
    case 'deliveries': return `${problem.count} form submission${problem.count === 1 ? '' : 's'} it did not receive after five tries (send ${problem.count === 1 ? 'it' : 'them'} again under Form submissions)`
    case 'own-check': return problem.outcome === 'timeout' ? 'it did not answer when SHADE asked whether it works' : problem.outcome === 'failed' ? 'SHADE could not ask it whether it works' : 'the plugin itself reports a problem (its message is on the Plugins page)'
  }
}

/**
 * One round on the worker (every 5 minutes, `pluginHealthSchedule`): calls every switched-on plugin's `health` check at
 * once, each within its limit, and stores each answer; then measures every switched-on plugin and raises the
 * `plugin-health` alert for those unhealthy for 10 minutes, once per stretch (how long is kept in Redis). Returns the
 * plugins the alert was raised for.
 */
export async function runHealthChecks(host: HealthCheckHost, signal: AbortSignal, now = () => new Date()): Promise<string[]> {
  const isOn = host.isOn ?? isPluginOn
  const plugins = host.plugins().filter(plugin => isOn(plugin.name))
  await Promise.all(plugins.map(async (plugin) => {
    if (typeof plugin.health !== 'function') return
    const result = await runCheck(plugin.health, host.contextFor(plugin.name), signal, host.timeoutMs ?? HEALTH_CHECK_TIMEOUT_MS)
    const values = { ...result, checkedAt: now() }
    await host.db.insert(pluginHealthChecks).values({ plugin: plugin.name, ...values })
      .onConflictDoUpdate({ target: pluginHealthChecks.plugin, set: values })
  }))
  signal.throwIfAborted()

  const alerts: { plugin: string, line: string }[] = []
  for (const plugin of plugins) {
    const at = now()
    const health = await measure(host.db, host.cache, plugin, at)
    if (!host.cache) continue
    if (health.healthy) {
      await host.cache.delete(unhealthyKey(plugin.name))
      continue
    }
    const stretch = await host.cache.get<{ since: number, alerted: boolean }>(unhealthyKey(plugin.name)) ?? { since: at.getTime(), alerted: false }
    const minutes = Math.floor((at.getTime() - stretch.since) / 60_000)
    if (!stretch.alerted && at.getTime() - stretch.since >= PLUGIN_UNHEALTHY_ALERT_MS) {
      alerts.push({ plugin: plugin.name, line: `The plugin ${plugin.name} has needed attention for ${minutes} minutes: ${health.problems.map(problemLine).join('; ')}. See the plugin on the Plugins page; if it lasts, contact its developer.` })
      stretch.alerted = true
    }
    // Kept a while past the next round: a worker that stops checking lets the stretch end by itself.
    await host.cache.set(unhealthyKey(plugin.name), stretch, 3 * HEALTH_CHECK_INTERVAL_MS)
  }
  if (alerts.length) await raiseAlert(host.system, 'plugin-health', { count: alerts.length, items: alerts.map(alert => alert.line), actorIds: [] }, now())
  return alerts.map(alert => alert.plugin)
}

/**
 * The round of health checks as a schedule: every 5 minutes on the worker container role, with core's other
 * schedules, on one worker at a time. It works on the host's own pool, not on the scheduler's transaction for the run:
 * a check may take 10 seconds, and each answer is kept whatever the others do.
 */
export function pluginHealthSchedule(host: HealthCheckHost): BackgroundSchedule {
  return {
    name: 'plugins.health',
    intervalMs: HEALTH_CHECK_INTERVAL_MS,
    run: async (_ctx: ServiceContext, signal: AbortSignal): Promise<void> => {
      await runHealthChecks(host, signal)
    }
  }
}
