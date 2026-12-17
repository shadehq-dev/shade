import type { ScheduleRun } from '../../../../kernel/schedules/scheduler.ts'
import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { notFound } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import type { ModuleHealthCheck, ShadeModule } from '../../../../kernel/modules/define.ts'
import { installedModules, type BackgroundSchedule } from '../../../../kernel/modules/loader.ts'
import { moduleKey } from '../../../../kernel/modules/names.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import type { Cache } from '../../../../kernel/ports.ts'
import { moduleErrorCount, raiseAlert, scrub } from '../../../../modules/errors/errors/server/index.ts'
// The module-health rule it raises, registered wherever it can be raised.
import './alerts.ts'
import { failedJobsOf } from '../../../../kernel/queue/module-jobs.ts'
// The webhooks part registers its bridge with this module at load (RS9g), so it is not imported here.
import { webhooksBridge } from './capability-bridges.ts'
import { FAILED_JOBS_WINDOW_MS, HEALTH_CHECK_INTERVAL_MS, PLUGIN_ERRORS_UNHEALTHY, PLUGIN_UNHEALTHY_ALERT_MS, scheduleRunKey } from '../../../../kernel/modules/measures.ts'
import type { HealthCheckOutcome, HealthProblem, InstalledModuleHealth } from '../shared/health.ts'
import { moduleHealthChecks } from './health.sql.ts'
import { processHealthOf } from './process-status.ts'
import { db } from './data.ts'

/*
 * Each module's health (decision 0013 point 19; module platform design §4.9): measured by SHADE from what core
 * observes, the same for trusted and untrusted modules, beside the module's own optional `health` check. Not a
 * capability, and never reported by the module about itself.
 *
 * - Measured: its processes on the current workers (failed or in backoff is unhealthy), how its schedules' last runs
 *   ended (a failed last run is unhealthy; kept in Redis by the worker's scheduler, `recordScheduleRun`), and the
 *   errors SHADE recorded for it in this hour and the hour before (10 or more is unhealthy; its warnings are counted
 *   apart and never make it unhealthy, decision 0018 point 2), and its webhook
 *   events that did not get through (decision 0013 point 16).
 * - Its own check: called every 5 minutes on the worker as the module's own actor, with a 10-second limit; no answer in
 *   time counts as unhealthy, as does one that throws. The last answer is kept in `module_health_checks`. An untrusted
 *   module's goes through the sandbox (`untrustedModuleOf` gives it one when its package says `health: true`).
 * - The same round raises the `module-health` alert when a module has been unhealthy for 10 minutes, once per stretch.
 */

/** How long the worker gives each `health` check (every `HEALTH_CHECK_INTERVAL_MS`, the health feature's round). */
export const HEALTH_CHECK_TIMEOUT_MS = 10_000
/** How long a module's own note, or its check's error, may be as stored. */
const HEALTH_NOTE_MAX = 200

const unhealthyKey = (plugin: string) => `plugin-unhealthy:${plugin}`

/** Measures one module. `cache` is the context's; without it (or while Redis does not answer) schedules show no run. */
async function measure(db: DbOrTx, cache: Cache | undefined, plugin: ShadeModule, now: Date): Promise<InstalledModuleHealth> {
  const processes = await processHealthOf(db, plugin.name, now)
  const schedules = await Promise.all((plugin.schedules ?? []).map(async (schedule) => {
    const run = await cache?.get<ScheduleRun>(scheduleRunKey(moduleKey(plugin.name, schedule.name))).catch(() => null)
    return { schedule: schedule.name, lastRun: run ? { ok: run.ok, ...(run.waited ? { waited: true as const } : {}), at: new Date(run.at).toISOString() } : null }
  }))
  const errors = await moduleErrorCount({ db }, plugin.name, now)
  // Shown apart, never a problem: a warning never makes a module unhealthy (decision 0018 point 2).
  const warnings = await moduleErrorCount({ db }, plugin.name, now, 'warning')
  const webhooks = webhooksBridge()
  const failedWebhooks = webhooks ? await webhooks.failedDeliveriesOf({ db }, plugin.name) : 0
  const failedJobs = await failedJobsOf(db, plugin.name, new Date(now.getTime() - FAILED_JOBS_WINDOW_MS))
  const [check] = await db.select().from(moduleHealthChecks).where(eq(moduleHealthChecks.module, plugin.name))
  const own = check ? { ok: check.ok, outcome: check.outcome as HealthCheckOutcome, note: check.note, checkedAt: check.checkedAt.toISOString() } : null

  const problems: HealthProblem[] = [
    ...processes.flatMap(row => (row.status === 'failed' || row.status === 'backoff' ? [{ kind: 'process' as const, process: row.process, status: row.status }] : [])),
    ...schedules.flatMap(row => (row.lastRun && !row.lastRun.ok ? [{ kind: 'schedule' as const, schedule: row.schedule }] : [])),
    ...(errors >= PLUGIN_ERRORS_UNHEALTHY ? [{ kind: 'errors' as const, count: errors }] : []),
    ...(failedWebhooks ? [{ kind: 'webhooks' as const, count: failedWebhooks }] : []),
    ...(failedJobs ? [{ kind: 'jobs' as const, count: failedJobs }] : []),
    ...(own && !own.ok ? [{ kind: 'own-check' as const, outcome: own.outcome }] : [])
  ]
  return {
    plugin: plugin.name,
    healthy: !problems.length,
    problems,
    measured: { processes, schedules, errors, warnings, failedWebhooks, failedJobs },
    own,
    hasCheck: typeof plugin.health === 'function'
  }
}

/** Every installed module's health, or one module's (`packages.read`), in the order of the catalog. */
export async function listInstalledModuleHealth(ctx: ServiceContext, plugin?: string, now = new Date()): Promise<InstalledModuleHealth[]> {
  assertCan(ctx.actor, 'packages.read')
  const plugins = installedModules().filter(candidate => plugin === undefined || candidate.name === plugin)
  return Promise.all(plugins.map(candidate => measure(db(ctx), ctx.cache, candidate, now)))
}

/** One module's health (`packages.read`); NOT_FOUND for a module that is not installed. */
export async function installedModuleHealth(ctx: ServiceContext, plugin: string, now = new Date()): Promise<InstalledModuleHealth> {
  const [health] = await listInstalledModuleHealth(ctx, plugin, now)
  if (!health) throw notFound({ key: 'packages.errors.moduleNotFound' }, 'Module not found')
  return health
}

/** What a round of health checks needs from the API. */
export interface HealthCheckHost {
  /** The API's own pool: the checks and the measuring run outside the scheduler's transaction. */
  db: DbOrTx
  cache?: Cache
  /** The installed modules (`installedModules`). */
  plugins: () => readonly ShadeModule[]
  /** Whether a module is switched on (`isInstalledModuleOn`): only those are checked and measured. */
  isOn?: (plugin: string) => boolean
  /** A context as the module's own actor, for its check. */
  contextFor: (plugin: string) => ServiceContext
  /** The system's context, for the alert. */
  system: ServiceContext
  /** How long a check may take (default 10 seconds; tests shorten it). */
  timeoutMs?: number
}

/** Runs one check within its time limit; never throws. */
async function runCheck(check: ModuleHealthCheck, ctx: ServiceContext, signal: AbortSignal, timeoutMs: number): Promise<{ ok: boolean, outcome: HealthCheckOutcome, note: string | null }> {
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
 * module's own note is never quoted.
 */
function problemLine(problem: HealthProblem): string {
  switch (problem.kind) {
    case 'process': return problem.status === 'failed' ? `its background work ${problem.process} has stopped (Restart it on the Modules page)` : `its background work ${problem.process} keeps stopping`
    case 'schedule': return `its task ${problem.schedule}, which runs at set times, failed the last time`
    case 'errors': return `${problem.count} errors in the last two hours (see Errors)`
    case 'webhooks': return `${problem.count} webhook event${problem.count === 1 ? '' : 's'} that did not get through after six tries (send ${problem.count === 1 ? 'it' : 'them'} again under Webhooks)`
    case 'jobs': return `${problem.count} job${problem.count === 1 ? '' : 's'} that gave up after all ${problem.count === 1 ? 'its' : 'their'} tries this week (see Errors)`
    case 'own-check': return problem.outcome === 'timeout' ? 'it did not answer when SHADE asked whether it works' : problem.outcome === 'failed' ? 'SHADE could not ask it whether it works' : 'the plugin itself reports a problem (its message is on the Modules page)'
  }
}

/**
 * One round on the worker (every 5 minutes, `installedModuleHealthSchedule`): calls every switched-on module's `health` check at
 * once, each within its limit, and stores each answer; then measures every switched-on module and raises the
 * `module-health` alert for those unhealthy for 10 minutes, once per stretch (how long is kept in Redis). Returns the
 * modules the alert was raised for.
 */
export async function runHealthChecks(host: HealthCheckHost, signal: AbortSignal, now = () => new Date()): Promise<string[]> {
  const isOn = host.isOn ?? isInstalledModuleOn
  const plugins = host.plugins().filter(plugin => isOn(plugin.name))
  await Promise.all(plugins.map(async (plugin) => {
    if (typeof plugin.health !== 'function') return
    const result = await runCheck(plugin.health, host.contextFor(plugin.name), signal, host.timeoutMs ?? HEALTH_CHECK_TIMEOUT_MS)
    const values = { ...result, checkedAt: now() }
    await db(host).insert(moduleHealthChecks).values({ module: plugin.name, ...values })
      .onConflictDoUpdate({ target: moduleHealthChecks.module, set: values })
  }))
  signal.throwIfAborted()

  const alerts: { plugin: string, line: string }[] = []
  for (const plugin of plugins) {
    const at = now()
    const health = await measure(db(host), host.cache, plugin, at)
    if (!host.cache) continue
    if (health.healthy) {
      await host.cache.delete(unhealthyKey(plugin.name))
      continue
    }
    const stretch = await host.cache.get<{ since: number, alerted: boolean }>(unhealthyKey(plugin.name)) ?? { since: at.getTime(), alerted: false }
    const minutes = Math.floor((at.getTime() - stretch.since) / 60_000)
    if (!stretch.alerted && at.getTime() - stretch.since >= PLUGIN_UNHEALTHY_ALERT_MS) {
      alerts.push({ plugin: plugin.name, line: `The plugin ${plugin.name} has needed attention for ${minutes} minutes: ${health.problems.map(problemLine).join('; ')}. See the plugin on the Modules page; if it lasts, contact its developer.` })
      stretch.alerted = true
    }
    // Kept a while past the next round: a worker that stops checking lets the stretch end by itself.
    await host.cache.set(unhealthyKey(plugin.name), stretch, 3 * HEALTH_CHECK_INTERVAL_MS)
  }
  if (alerts.length) await raiseAlert(host.system, 'package-health', { count: alerts.length, items: alerts.map(alert => alert.line), actorIds: [] }, now())
  return alerts.map(alert => alert.plugin)
}

/**
 * The round of health checks as a schedule: every 5 minutes on the worker container role, with core's other
 * schedules, on one worker at a time. It works on the host's own pool, not on the scheduler's transaction for the run:
 * a check may take 10 seconds, and each answer is kept whatever the others do.
 */
export function installedModuleHealthSchedule(host: HealthCheckHost): BackgroundSchedule {
  return {
    name: 'packages.health',
    intervalMs: HEALTH_CHECK_INTERVAL_MS,
    run: async (_ctx: ServiceContext, signal: AbortSignal): Promise<void> => {
      await runHealthChecks(host, signal)
    }
  }
}
