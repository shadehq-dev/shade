import { monitorEventLoopDelay } from 'node:perf_hooks'
import { countErrorGroupsOpenedSince, listPluginHealth, metrics, usageForMetrics, queueBacklog, queueNames, systemContext, type MetricsRegistry } from '@shadestack/core/services'
import { moduleOfPart, moduleState, installedPlugins, knownParts } from '@shadestack/core/plugins'
import { baseContext } from '../http/context.ts'
import type { Runtime } from '../bootstrap/runtime.ts'

/*
 * What is measured when Prometheus scrapes (decision 0018 point 11.4): each collector reads the state it reports, within a
 * time limit of its own, and one that fails (a slow database) leaves the others alone (`shade_collector_up`).
 * The database pool is not here: postgres.js keeps no counts of its connections to read, so `shade_database_up` (a
 * `select 1`) is what is cheap to know.
 *
 * The instance-wide numbers (the queues, error groups, plugin health) come from the `worker` and `all` roles only: every
 * container would report the same, and summing them would count each twice. Every role reports itself (memory, event
 * loop, Redis, database).
 */

const HOUR_MS = 3_600_000

// Usage limits per instance (decision 0004 point 15.8): what each limit has used, and its maximum where the operator set one.
const LIMITS = ['storage', 'database', 'entries', 'team-members', 'accounts', 'emails-per-day', 'queued-jobs', 'api-requests'] as const
const limitUsed = metrics.gauge({ name: 'shade_limit_used', help: 'What each usage limit has used: bytes for storage and the database, else a count.', labels: { limit: LIMITS } })
const limitMaxGauge = metrics.gauge({ name: 'shade_limit_max', help: 'Each usage limit the operator set, in the same unit as shade_limit_used; absent for no limit.', labels: { limit: LIMITS } })
const databaseUp = metrics.gauge({ name: 'shade_database_up', help: 'Whether the database answers a query (1) or not (0).' })
const redisUp = metrics.gauge({ name: 'shade_redis_up', help: 'Whether Redis answers (1) or not (0).' })
const memory = metrics.gauge({
  name: 'shade_process_memory_bytes',
  help: 'This process\'s memory: resident set size, V8 heap in use, V8 heap total and external memory.',
  labels: { kind: ['rss', 'heap_used', 'heap_total', 'external'] }
})
const loopDelay = metrics.gauge({
  name: 'shade_event_loop_delay_seconds',
  help: 'How late the event loop ran its timers since the last scrape: the mean, the 99th percentile and the longest.',
  labels: { stat: ['mean', 'p99', 'max'] }
})
const queueJobs = metrics.gauge({
  name: 'shade_queue_jobs',
  help: 'Jobs in a queue in Redis by state: ready, delayed (waiting for a retry) or claimed (a worker is running them).',
  labels: { queue: queueNames, state: ['ready', 'delayed', 'claimed'] }
})
const queueWaiting = metrics.gauge({
  name: 'shade_queue_waiting_jobs',
  help: 'Jobs whose time has come that are not finished yet (waiting, sent or running), from the outbox.',
  labels: { queue: queueNames }
})
const queueOldest = metrics.gauge({
  name: 'shade_queue_oldest_job_age_seconds',
  help: 'How long the oldest job that is due and not finished has been due. 0 for a queue with none.',
  labels: { queue: queueNames }
})
const errorGroups = metrics.gauge({ name: 'shade_error_groups_opened_last_hour', help: 'Error groups first seen in the last hour.' })
const pluginHealthy = metrics.gauge({
  name: 'shade_plugin_healthy',
  help: 'Whether SHADE measures an installed plugin healthy (1) or not (0), as the Plugins page shows it.',
  labels: { plugin: () => installedPlugins().map(plugin => plugin.name) }
})
const featureStates = metrics.gauge({
  name: 'shade_feature_state',
  help: 'The state of each core feature: 1 for the state it is in (on, off, or paused after repeated failures), 0 for the others.',
  labels: { feature: () => knownParts(), state: ['on', 'off', 'paused'] }
})

/** Registers the API's collectors; returns a function that removes them and stops the event-loop monitor. */
export function registerCollectors(runtime: Runtime, registry: MetricsRegistry = metrics): () => void {
  const loop = monitorEventLoopDelay({ resolution: 20 })
  loop.enable()
  const remove = [
    registry.collector({
      name: 'process',
      gauges: [memory, loopDelay],
      collect: async (set) => {
        const { rss, heapUsed, heapTotal, external } = process.memoryUsage()
        set(memory, { kind: 'rss' }, rss)
        set(memory, { kind: 'heap_used' }, heapUsed)
        set(memory, { kind: 'heap_total' }, heapTotal)
        set(memory, { kind: 'external' }, external)
        // Nanoseconds; the monitor starts over for the next scrape. NaN while it has seen nothing.
        const seen = loop.count > 0
        set(loopDelay, { stat: 'mean' }, seen ? loop.mean / 1e9 : 0)
        set(loopDelay, { stat: 'p99' }, seen ? loop.percentile(99) / 1e9 : 0)
        set(loopDelay, { stat: 'max' }, seen ? loop.max / 1e9 : 0)
        loop.reset()
      }
    }),
    registry.collector({
      name: 'database',
      gauges: [databaseUp],
      timeoutMs: 1500,
      collect: async (set) => {
        // A failure is the answer: down. (The collector's own failure would only say "unknown".)
        const up = await runtime.db.$client`select 1`.then(() => 1, () => 0)
        set(databaseUp, undefined, up)
      }
    }),
    registry.collector({
      name: 'redis',
      gauges: [redisUp],
      timeoutMs: 1500,
      collect: async (set) => {
        set(redisUp, undefined, await runtime.redis.healthy(1000) ? 1 : 0)
      }
    })
  ]
  if (runtime.config.runsBackground) {
    const system = () => systemContext(baseContext(runtime, 'cli'), 'metrics')
    remove.push(
      registry.collector({
        name: 'queues',
        gauges: [queueJobs, queueWaiting, queueOldest],
        collect: async (set) => {
          const now = new Date()
          const names = queueNames()
          const [depths, backlog] = await Promise.all([
            Promise.all(names.map(async name => [name, await runtime.redis.ports.queue.depth(name)] as const)),
            queueBacklog(runtime.db, now)
          ])
          for (const [queue, depth] of depths) {
            for (const state of ['ready', 'delayed', 'claimed'] as const) set(queueJobs, { queue, state }, depth[state])
          }
          const waiting = new Map(backlog.map(row => [row.queue, row]))
          for (const queue of names) {
            set(queueWaiting, { queue }, waiting.get(queue)?.waiting ?? 0)
            const oldest = waiting.get(queue)?.oldestDueAt
            set(queueOldest, { queue }, oldest ? Math.max(0, (now.getTime() - oldest.getTime()) / 1000) : 0)
          }
        }
      }),
      registry.collector({
        name: 'error_groups',
        gauges: [errorGroups],
        collect: async (set) => {
          set(errorGroups, undefined, await countErrorGroupsOpenedSince(runtime.db, new Date(Date.now() - HOUR_MS)))
        }
      }),
      registry.collector({
        name: 'limits',
        gauges: [limitUsed, limitMaxGauge],
        timeoutMs: 5000,
        collect: async (set) => {
          for (const usage of await usageForMetrics(runtime.db)) {
            set(limitUsed, { limit: usage.limit }, usage.used)
            if (usage.max !== null) set(limitMaxGauge, { limit: usage.limit }, usage.max)
          }
        }
      }),
      registry.collector({
        name: 'features',
        gauges: [featureStates],
        collect: async (set) => {
          for (const feature of knownParts()) {
            for (const state of ['on', 'off', 'paused'] as const) set(featureStates, { feature, state }, moduleState(moduleOfPart(feature) ?? feature) === state ? 1 : 0)
          }
        }
      }),
      registry.collector({
        name: 'plugins',
        gauges: [pluginHealthy],
        timeoutMs: 5000,
        collect: async (set) => {
          for (const health of await listPluginHealth(system())) set(pluginHealthy, { plugin: health.plugin }, health.healthy ? 1 : 0)
        }
      })
    )
  }
  return () => {
    loop.disable()
    for (const undo of remove) undo()
  }
}
