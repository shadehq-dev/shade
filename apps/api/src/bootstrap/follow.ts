import { follow, forgetOpenBreakers, settleContentClears, loadCustomRoles, refreshModuleSwitch, refreshMaintenance, untrustedSwitchState, type CoordinationClock, type Follower, type RereadCause } from '@shadestack/core/services'
import { reportOnce, reportRecovered } from './capture.ts'
import type { Runtime } from './runtime.ts'

/**
 * How often each container compares the untrusted plugins' switch and versions with Postgres (decision 0011): a sandbox
 * stop or switch reaches every container within this even when its message is lost. The rest waits for
 * `SAFETY_REREAD_MS` (60 seconds).
 */
export const UNTRUSTED_SWITCH_REREAD_MS = 5000

/** What made a follower re-read, for the warning logged when the reload is slow. */
function rereadAction(cause: RereadCause, what: string): string {
  switch (cause.by) {
    case 'message': return `re-reading ${what} for a ${cause.channel} message (${cause.message.kind})`
    case 'reconnect': return `re-reading ${what} after Redis came back`
    case 'subscribed': return `re-reading ${what} once subscribed to their messages`
    case 'safety': return `the 60-second safety re-read of ${what}`
  }
}

/**
 * A follower's re-read, with its failures logged once per outage (`reportOnce`): a re-read that succeeds again ends the
 * outage, so the next one is logged too.
 */
function guarded(key: string, message: string, reread: (cause: RereadCause) => Promise<void>): { reread: (cause: RereadCause) => Promise<void>, onError: (error: unknown) => void } {
  return {
    reread: async (cause) => {
      await reread(cause)
      reportRecovered(key)
    },
    onError: error => void reportOnce(key, message, error)
  }
}

/**
 * The followers of `runtime.follow()`: what a container keeps in memory follows the changes the others announce
 * (decision 0007 point 3). `forgetAddresses` makes the Site URL, the time zone, the frontends and the admin's frames be
 * read again at their next use. Resolves once they are made; each one's `ready` settles once it is subscribed.
 */
export async function followChanges(runtime: Runtime, options: { clock?: CoordinationClock, forgetAddresses: () => void }): Promise<Follower[]> {
  const { messages } = runtime.redis.ports
  const timing = options.clock ? { clock: options.clock } : {}
  // What the sandbox runs on now: the 5-second re-read compares against it.
  let untrustedSeen = await untrustedSwitchState({ db: runtime.db }).catch(() => undefined)
  return [
    // The switch and the sandbox (decisions 0011, 0011): what a container runs follows what the admin chose.
    follow({
      messages,
      channels: ['plugins', 'sandbox'],
      ...timing,
      ...guarded('plugin-switch', 'could not re-read which plugins are on', cause => runtime.reloadUntrustedPlugins({ action: rereadAction(cause, 'the plugins') }))
    }),
    // The switchable modules that are off (decision 0003 point 20.5): routes, schedules and queues follow the switch.
    follow({
      messages,
      channels: ['modules'],
      ...timing,
      ...guarded('module-switch', 'could not re-read which modules are off', () => refreshModuleSwitch(runtime.db))
    }),
    // Maintenance mode (decision 0004 point 14.1): every 5 seconds too, as the untrusted plugins' switch, so a lost message
    // costs seconds, not a minute.
    follow({
      messages,
      channels: ['maintenance'],
      ...timing,
      safetyMs: UNTRUSTED_SWITCH_REREAD_MS,
      ...guarded('maintenance', 'could not re-read maintenance mode', () => refreshMaintenance(runtime.db))
    }),
    // "Try now" on an outside service (decision 0018 point 13.10): every container asks the shared breaker again, instead of
    // refusing until the time it saw. The 60-second safety re-read does the same, which only costs a Redis call.
    follow({
      messages,
      channels: ['breakers'],
      ...timing,
      ...guarded('breakers', 'could not forget the breakers seen open', async () => forgetOpenBreakers())
    }),
    // Custom roles (decision 0010).
    follow({
      messages,
      channels: ['roles'],
      ...timing,
      ...guarded('roles', 'could not re-read the custom roles', () => loadCustomRoles(runtime.db))
    }),
    // Untrusted plugins must not wait a minute for a lost message (decision 0011): every 5 seconds one small query
    // compares their switch and versions with what this container saw, and the sandbox reloads only when they
    // changed.
    follow({
      messages,
      channels: [],
      ...timing,
      safetyMs: UNTRUSTED_SWITCH_REREAD_MS,
      ...guarded('untrusted-switch', 'could not re-read the untrusted plugins\' switch', async () => {
        const state = await untrustedSwitchState({ db: runtime.db })
        if (state === untrustedSeen) return
        untrustedSeen = state
        await runtime.reloadUntrustedPlugins({ action: 'the 5-second re-read of the untrusted plugins\' switch' })
      })
    }),
    // A content clear of the plugins' cache this container could not make while Redis was down (decision 0007 point 3):
    // made good within 5 seconds of Redis answering again, even when nothing else here calls the cache.
    follow({
      messages,
      channels: [],
      ...timing,
      safetyMs: UNTRUSTED_SWITCH_REREAD_MS,
      ...guarded('cache-clears', 'could not clear the plugins\' cache after Redis was down', () => settleContentClears(runtime.redis.ports.cache))
    }),
    // The Site URL and time zone, the frontends and the admin's frames (decisions 0012, 0016): forgotten, so the next use reads
    // them again. A plugin switched on or off frames its addresses or stops.
    follow({
      messages,
      channels: ['site', 'plugins'],
      ...timing,
      reread: async () => options.forgetAddresses()
    })
  ]
}
