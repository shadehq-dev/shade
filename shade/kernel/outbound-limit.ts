import { memoryCoordination } from './coordination/memory.ts'
import { log } from './log.ts'
import { metrics } from './metrics.ts'
import { hostOf, OUTBOUND_LIMIT_DEFAULT, OutboundFailure } from './outbound-errors.ts'
import type { Counters } from './ports.ts'

/*
 * The outbound rate limit (decision 0008 point 3.5; beside the breaker, decision 0019 point 13): every call a plugin, trusted or
 * untrusted, makes out through `guardedFetch` counts against a limit per plugin and per destination host, so one plugin
 * cannot flood a host or use SHADE to attack a third party, and a loop in a plugin cannot spend the instance's name.
 *
 * - One counter per `plugin:<name>` and host (with its port), in a fixed window of one minute, on the instance's
 *   counters (Redis, shared by every container; decision 0003 point 3).
 * - Over the limit the call is refused at once, never queued: `OutboundFailure` with reason `throttled` and `retryAt`,
 *   the time the window ends. The breaker never sees it (nothing was sent, nothing failed).
 * - The default is 120 calls per minute per host. A plugin may declare a lower limit in its `network` capability
 *   (`callsPerMinute`) and an admin may set a lower one still; neither may go above the default.
 * - Only plugins are limited here: core's own callers (webhooks, publishing, email) keep their breakers and their own
 *   retry rules.
 * - When Redis does not answer, the container's own counters stand in, as the breaker's do: the call is not stopped by
 *   an outage (decision 0019 point 13.6).
 * - Throttled calls are counted for the Plugins page in a second counter over an hour.
 */

export { OUTBOUND_LIMIT_DEFAULT }
export const OUTBOUND_LIMIT_WINDOW_MS = 60_000
/** How long throttled calls are counted for the Plugins page. */
export const OUTBOUND_THROTTLED_WINDOW_MS = 3_600_000

const CALLS = 'outbound'
const THROTTLED = 'outbound-throttled'

const LABELS = { owner: { max: 64 }, host: { max: 50 } } as const
const throttledTotal = metrics.counter({ name: 'shade_outbound_throttled_total', help: 'Calls out not made because the plugin was over its limit for the host, by owner and host (decision 0008 point 3).', labels: LABELS })

let shared: Counters | null = null
let fallback: Counters = memoryCoordination().counters
let warnedAt = 0
const WARN_EVERY_MS = 60_000

/** The instance's counters (the Redis driver's), from start; null goes back to this process's own (tests). */
export function useOutboundCounters(counters: Counters | null): void {
  shared = counters
  fallback = memoryCoordination().counters
}

/** The lower of what a plugin declared and an admin set, never above the default. */
export function effectiveOutboundLimit(declared?: number | null, admin?: number | null): number {
  return Math.max(1, Math.min(OUTBOUND_LIMIT_DEFAULT, declared ?? OUTBOUND_LIMIT_DEFAULT, admin ?? OUTBOUND_LIMIT_DEFAULT))
}

/** The counter's key for a plugin's calls to a host. */
export const outboundKey = (plugin: string, host: string) => `${plugin}:${host}`

/** A plugin's name from an owner (`plugin:shop`), or null for a core caller. */
export const pluginOfOwner = (owner: string) => owner.startsWith('plugin:') ? owner.slice('plugin:'.length) : null

async function step<T>(work: (counters: Counters) => Promise<T>): Promise<T> {
  if (shared) {
    try {
      return await work(shared)
    } catch (error) {
      if (Date.now() - warnedAt >= WARN_EVERY_MS) {
        warnedAt = Date.now()
        log.warn('the outbound counters in Redis do not answer: each container counts its own for now', { error })
      }
    }
  }
  return work(fallback)
}

/**
 * Counts one call of `owner` to `target`'s host and refuses it at once when it is over `limit` (default: the default
 * limit): throws `OutboundFailure('throttled')`. Does nothing for a core caller.
 */
export async function countOutboundCall(owner: string, target: string | URL, limit: number = OUTBOUND_LIMIT_DEFAULT): Promise<void> {
  const plugin = pluginOfOwner(owner)
  if (!plugin) return
  const host = target instanceof URL ? target.host : hostWithPort(target)
  const key = outboundKey(plugin, host)
  const hit = await step(counters => counters.hit(`${CALLS}:${key}`, { limit, windowMs: OUTBOUND_LIMIT_WINDOW_MS }))
  if (hit.allowed) return
  await step(counters => counters.hit(`${THROTTLED}:${key}`, { limit: Number.MAX_SAFE_INTEGER, windowMs: OUTBOUND_THROTTLED_WINDOW_MS }))
  throttledTotal.inc({ owner, host })
  throw new OutboundFailure('throttled', host, `The ${plugin} plugin made more than ${limit} calls to ${host} in a minute; SHADE does not send more until ${clockTime(hit.resetAt)}`, hit.resetAt)
}

/** What the Plugins page shows for one plugin and host: calls in the last window, throttled calls in the last hour. */
export interface OutboundUse {
  plugin: string
  host: string
  calls: number
  throttled: number
}

/** The plugins' counters as the instance holds them now, most throttled first. */
export async function listOutboundUse(): Promise<OutboundUse[]> {
  const keys = await step(async counters => [...await counters.keys(`${CALLS}:`), ...await counters.keys(`${THROTTLED}:`)])
  const pairs = new Set(keys.map(key => key.slice(key.indexOf(':') + 1)))
  const rows: OutboundUse[] = []
  for (const pair of pairs) {
    const split = pair.indexOf(':')
    const [calls, throttled] = await step(counters => Promise.all([counters.peek(`${CALLS}:${pair}`), counters.peek(`${THROTTLED}:${pair}`)]))
    if (calls || throttled) rows.push({ plugin: pair.slice(0, split), host: pair.slice(split + 1), calls, throttled })
  }
  return rows.sort((a, b) => b.throttled - a.throttled || b.calls - a.calls || a.plugin.localeCompare(b.plugin) || a.host.localeCompare(b.host))
}

const hostWithPort = (target: string) => {
  try {
    return new URL(target).host || hostOf(target)
  } catch {
    return hostOf(target)
  }
}

const clockTime = (at: number) => `${new Date(at).toISOString().slice(11, 19)} UTC`
