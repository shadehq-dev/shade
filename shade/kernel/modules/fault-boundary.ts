import type { ServiceContext } from '../context.ts'
import type { DbOrTx } from '../db/index.ts'
import { isSwitchableModule, knownModules, knownParts, moduleOfPart, type ModuleHealth, type ModuleProblem } from '../module-switch.ts'
import type { BackgroundSchedule } from '../plugins/loader.ts'
import type { Cache, ModuleAlert, PartErrorHours } from '../ports.ts'
import { failedJobsOfParts } from '../queue/queue.ts'
import type { ScheduleRun } from '../schedules/scheduler.ts'
import { FAILED_JOBS_WINDOW_MS, HEALTH_CHECK_INTERVAL_MS, PLUGIN_ERRORS_UNHEALTHY, PLUGIN_UNHEALTHY_ALERT_MS, scheduleRunKey } from './measures.ts'
import { moduleSwitchRows, pauseModule } from './module-switches.ts'

/*
 * The kernel's fault boundary (decision 0003, point 20.6; decision 0019 point 1.1): each module's health, measured as a
 * plugin's is (`features/plugin-manager/server/health.ts`, decision 0013 point 19, with the same `measures.ts`), from
 * what SHADE already records about its parts (a schedule, a queue and an error name the part they came from; the part
 * belongs to one module, `moduleOfPart`):
 * - its schedules (`BackgroundSchedule.feature`): a failed last run (kept in Redis by the worker's scheduler);
 * - its queued jobs (`QueueSettings.feature`): any that gave up after all their tries in the last 7 days
 *   (`queue_outbox.outcome`), and the errors a failed try recorded;
 * - the errors SHADE recorded for them in this hour and the hour before (`error_log.feature`, set by the worker's capture
 *   points): 10 or more. The error log is the errors part's, so it answers through a port (`PartErrorHours`).
 * What happened before an admin's last resume is not counted again (`module_switches.resumed_at`): the schedule's last
 * run must be later, the jobs must have finished later, and the errors count from the next full hour.
 * Errors of a module's routes are not counted (anyone can send a request that fails), and the listeners of core events
 * report to their caller, so neither pauses a module.
 *
 * A round costs three queries, whatever the number of modules: the switch's rows, the errors (one query, through the
 * port) and the failed jobs of every part (`failedJobsOfParts`).
 *
 * Who pauses: the worker's round (`moduleHealthSchedule`, every 5 minutes, one worker per due time on the scheduler's
 * lease), as the system; `pauseModule` takes the advisory lock and does nothing twice, so two workers could not pause it
 * twice either. A switchable module with a problem is paused and stays paused (no flapping) until an admin resumes it. A
 * module without a switch is never paused: it is listed with its problems, and the `module-health` alert (raised through
 * the errors part's port, `ModuleAlert`) names it after 10 minutes, once per stretch, as a plugin's is.
 */

const unhealthyKey = (module: string) => `module-unhealthy:${module}`
const HOUR_MS = 60 * 60_000
const hourOf = (date: Date) => new Date(Math.floor(date.getTime() / HOUR_MS) * HOUR_MS)

/** The schedules the health needs to know: their names, and the part each belongs to. */
export type ModuleSchedules = readonly Pick<BackgroundSchedule, 'name' | 'feature'>[]

/** The errors part's answers (decision 0019 point 1.3: the kernel names no module), set when it loads. */
let ports: { errorHours: PartErrorHours, alert: ModuleAlert } | null = null

/** Sets how the fault boundary counts each part's errors and raises its alert: the errors part, when it loads. Null removes them (tests). */
export function setModuleFaultPorts(set: { errorHours: PartErrorHours, alert: ModuleAlert } | null): void {
  ports = set
}

function faultPorts(): { errorHours: PartErrorHours, alert: ModuleAlert } {
  // Deny by default: without the errors part's answers the round would count nothing and pause nothing, unseen.
  if (!ports) throw new Error('No error counts or alert are installed, so the modules\' health can\'t be measured: load the errors part (shade/exports/core)')
  return ports
}

/** Measures every module at once, in the order the modules are registered, with three queries. */
export async function measureModules(db: DbOrTx, cache: Cache | undefined, schedules: ModuleSchedules, now: Date): Promise<ModuleHealth[]> {
  const { errorHours } = faultPorts()
  const rows = new Map((await moduleSwitchRows(db)).map(row => [row.name, row]))
  const resumedAt = (module: string) => rows.get(module)?.resumedAt ?? null
  const parts = knownParts().flatMap((part) => {
    const module = moduleOfPart(part)
    return module === undefined ? [] : [{ part, module }]
  })
  // From the last resume on (the next full hour for the errors, which the log counts per hour); else the usual windows.
  const errorsFrom = (module: string) => {
    const at = resumedAt(module)
    return Math.max(hourOf(now).getTime() - HOUR_MS, at ? hourOf(at).getTime() + HOUR_MS : 0)
  }
  const jobsFrom = (module: string) => new Date(Math.max(now.getTime() - FAILED_JOBS_WINDOW_MS, resumedAt(module)?.getTime() ?? 0))
  const [errors, failedJobs] = await Promise.all([
    errorHours(db, new Date(hourOf(now).getTime() - HOUR_MS)),
    failedJobsOfParts(db, new Map(parts.map(({ part, module }) => [part, jobsFrom(module)])))
  ])
  const measure = async (module: string): Promise<ModuleHealth> => {
    const row = rows.get(module)
    const optional = isSwitchableModule(module)
    const since = resumedAt(module)
    const runs = await Promise.all(schedules.filter(schedule => schedule.feature !== undefined && moduleOfPart(schedule.feature) === module).map(async (schedule) => {
      const run = await cache?.get<ScheduleRun>(scheduleRunKey(schedule.name)).catch(() => null)
      return { schedule: schedule.name, lastRun: run ? { ok: run.ok, ...(run.waited ? { waited: true as const } : {}), at: new Date(run.at).toISOString() } : null }
    }))
    const errorCount = errors.filter(entry => moduleOfPart(entry.part) === module && entry.hour.getTime() >= errorsFrom(module)).reduce((sum, entry) => sum + entry.count, 0)
    const jobs = parts.filter(each => each.module === module).reduce((sum, each) => sum + (failedJobs.get(each.part) ?? 0), 0)
    const problems: ModuleProblem[] = [
      ...runs.flatMap(run => (run.lastRun && !run.lastRun.ok && (!since || new Date(run.lastRun.at) > since) ? [{ kind: 'schedule' as const, schedule: run.schedule }] : [])),
      ...(errorCount >= PLUGIN_ERRORS_UNHEALTHY ? [{ kind: 'errors' as const, count: errorCount }] : []),
      ...(jobs ? [{ kind: 'jobs' as const, count: jobs }] : [])
    ]
    const enabled = row?.enabled ?? true
    const paused = optional && enabled && !!row?.pausedAt
    return {
      module,
      optional,
      state: !enabled ? 'off' : paused ? 'paused' : 'on',
      healthy: !enabled || (!paused && !problems.length),
      problems,
      measured: { schedules: runs, errors: errorCount, failedJobs: jobs },
      pausedAt: paused ? row?.pausedAt?.toISOString() ?? null : null,
      pausedReason: paused ? row?.pausedReason ?? [] : []
    }
  }
  return Promise.all(knownModules().map(measure))
}

/** What a round of the modules' health needs from the worker. */
export interface ModuleHealthHost {
  /** The API's own pool. */
  db: DbOrTx
  cache?: Cache
  /** The schedules as the worker runs them (the ones tagged with a part are counted). */
  schedules: () => ModuleSchedules
  /** The system's context: it pauses and raises the alert. */
  system: ServiceContext
}

/** A problem in the alert's words (English, as alerts are stored), plain enough for an admin who is not a developer. */
function problemLine(problem: ModuleProblem): string {
  switch (problem.kind) {
    case 'schedule': return `its task ${problem.schedule}, which runs at set times, failed the last time`
    case 'errors': return `${problem.count} errors in its tasks and jobs in the last two hours (see Errors)`
    case 'jobs': return `${problem.count} job${problem.count === 1 ? '' : 's'} that gave up after all ${problem.count === 1 ? 'its' : 'their'} tries this week (see Errors)`
  }
}

/**
 * One round on the worker: measures every module that is on, pauses each switchable one with a problem (audited, and
 * the other containers hear it), and raises the `module-health` alert for the modules paused in this round and for the
 * ones without a switch that have had a problem for 10 minutes (once per stretch, kept in Redis). Returns the modules
 * the alert was raised for.
 */
export async function runModuleHealth(host: ModuleHealthHost, now = new Date()): Promise<string[]> {
  const { alert } = faultPorts()
  const alerts: { module: string, line: string }[] = []
  for (const health of await measureModules(host.db, host.cache, host.schedules(), now)) {
    if (health.state !== 'on') {
      await host.cache?.delete(unhealthyKey(health.module))
      continue
    }
    if (health.optional) {
      if (health.problems.length && await pauseModule(host.system, health.module, health.problems)) {
        alerts.push({ module: health.module, line: `The ${health.module} module was paused: ${health.problems.map(problemLine).join('; ')}. Its background work has stopped and its addresses answer "try again later". Resume it under Settings, Modules, once the cause is fixed.` })
      }
      continue
    }
    if (!host.cache) continue
    if (!health.problems.length) {
      await host.cache.delete(unhealthyKey(health.module))
      continue
    }
    const stretch = await host.cache.get<{ since: number, alerted: boolean }>(unhealthyKey(health.module)) ?? { since: now.getTime(), alerted: false }
    if (!stretch.alerted && now.getTime() - stretch.since >= PLUGIN_UNHEALTHY_ALERT_MS) {
      alerts.push({ module: health.module, line: `The ${health.module} module has needed attention for ${Math.floor((now.getTime() - stretch.since) / 60_000)} minutes: ${health.problems.map(problemLine).join('; ')}. SHADE needs it, so it keeps running; if it lasts, contact the person who looks after this instance.` })
      stretch.alerted = true
    }
    await host.cache.set(unhealthyKey(health.module), stretch, 3 * HEALTH_CHECK_INTERVAL_MS)
  }
  if (alerts.length) await alert(host.system, { count: alerts.length, items: alerts.map(each => each.line) }, now)
  return alerts.map(each => each.module)
}

/** The round as a schedule: every 5 minutes on the worker container role, with core's other schedules, on one worker at a time. */
export function moduleHealthSchedule(host: ModuleHealthHost): BackgroundSchedule {
  return {
    name: 'modules.health',
    intervalMs: HEALTH_CHECK_INTERVAL_MS,
    run: async (): Promise<void> => {
      await runModuleHealth(host)
    }
  }
}
