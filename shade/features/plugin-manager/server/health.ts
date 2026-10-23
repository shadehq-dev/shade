import type { ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import type { ShadePlugin } from '../../../kernel/plugins/define'

/*
 * Each plugin's health (decision 0010 point 23): measured by SHADE from what core observes, the same for trusted and
 * untrusted plugins, beside the plugin's own optional `health` check. Not a capability.
 *
 * Scaffold (plugin platform, Phase 3): the signatures only. Not exported from `@shadestack/core/services` until built.
 */

/** One plugin's health, as the Plugins page's health card shows it (`GET /api/plugins/:name/health`). */
export interface PluginHealth {
  plugin: string
  /** What SHADE measured. */
  measured: {
    healthy: boolean
    processes: { process: string, status: string, restarts: number }[]
    schedules: { schedule: string, lastResult: 'ok' | 'failed' | null, lastRunAt: string | null }[]
    deadLetters: number
    routeErrors: number
    sandboxErrors: number
    failedWebhooks: number
  }
  /** The plugin's own check's last answer; null when it has none or it never answered. */
  own: { ok: boolean, note: string | null, checkedAt: string } | null
}

/** What `runHealthChecks` needs from the API: the plugins that are on, and a context made for each. */
export interface HealthCheckHost {
  db: DbOrTx
  /** The plugins switched on, with their `health` checks. */
  plugins: () => readonly ShadePlugin[]
  /** A context as the plugin's own actor (`asPluginItself`, `asPlugin` after naming PR 12). */
  contextFor: (plugin: string) => ServiceContext
}

/** How often the worker calls each `health` check, and how long one may take. */
export const HEALTH_CHECK_INTERVAL_MS = 5 * 60_000
export const HEALTH_CHECK_TIMEOUT_MS = 10_000

/** One plugin's health (`plugins.read`). */
export async function pluginHealth(ctx: ServiceContext, plugin: string): Promise<PluginHealth> {
  void [ctx, plugin]
  // TODO: Build health from processes, schedules, dead letters, route and sandbox errors and failed webhooks;
  // call each `health` check every 5 minutes with a 10 s limit, no answer counts as unhealthy (plugin platform design
  // §4.9 health). The processes part is built: `processHealthOf(ctx.db, plugin)` (process-status.ts) gives each
  // process on the current workers with its status, restarts and whether it counts as healthy (not failed, not in
  // backoff), for `measured.processes` and `measured.healthy`.
  throw new Error('Not built yet: pluginHealth')
}

/** Calls every plugin's `health` check every 5 minutes on the worker until `signal` aborts, storing each answer. */
export async function runHealthChecks(host: HealthCheckHost, signal: AbortSignal): Promise<void> {
  void [host, signal]
  // TODO: Build health from processes, schedules, dead letters, route and sandbox errors and failed webhooks;
  // call each `health` check every 5 minutes with a 10 s limit, no answer counts as unhealthy (plugin platform design
  // §4.9 health: the last answer in `plugin_health_checks`; untrusted plugins' through the bridge).
  throw new Error('Not built yet: runHealthChecks')
}
