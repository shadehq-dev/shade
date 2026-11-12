import {
  listUntrustedPluginRows,
  log,
  refreshPluginSwitch,
  stopUntrustedPlugin,
  untrustedPluginOf,
  untrustedPluginsVersion
} from '@shadestack/core/services'
import { isPluginOn, setUntrustedPlugins, type ShadePlugin } from '@shadestack/core/plugins'
import { baseContext } from '../http/context.ts'
import { SandboxHost, slowReloadWarning } from '../sandbox/host.ts'
import { reportOnce, reportRecovered, sandboxCrashes, type ReportError } from './capture.ts'
import { oneAtATime } from './one-at-a-time.ts'
import type { Runtime } from './runtime.ts'

/** What asked for a reload of the untrusted plugins, and how long its own steps before it took (in milliseconds). */
export interface ReloadCause {
  action: string
  steps?: Record<string, number>
}

/**
 * The untrusted plugins' sync with the sandbox (decision 0007): reads them and the switch from Postgres and brings the
 * sandbox in line. `runtime` is read when a reload runs, as it is made after this.
 */
export function createUntrustedSync(runtime: () => Runtime, onHookError: (plugin: string, hook: string, error: unknown) => void, report: ReportError) {
  let sandbox: SandboxHost | undefined
  let untrustedVersion: string | undefined
  let untrustedRows: Awaited<ReturnType<typeof listUntrustedPluginRows>> = []

  /** One reload of the untrusted plugins (`reloadUntrustedPlugins`, which queues them). */
  async function reloadUntrusted(cause?: ReloadCause): Promise<void> {
    const { config, db } = runtime()
    // Over its CPU or memory cap, a plugin is stopped and switched off for every process (decision 0007).
    sandbox ??= new SandboxHost(baseContext(runtime(), 'api'), {
      limits: { memoryMb: config.SANDBOX_MEMORY_MB, cpuPercent: config.SANDBOX_CPU_PERCENT },
      onLimit: async (name, reason) => {
        await stopUntrustedPlugin(baseContext(runtime(), 'cli'), name, reason)
        await runtime().reloadUntrustedPlugins({ action: `stopping ${name} over its limits` })
      },
      onCrash: sandboxCrashes(report)
    })
    const steps: Record<string, number> = { ...cause?.steps }
    let at = Date.now()
    const step = (name: string) => {
      steps[name] = Date.now() - at
      at = Date.now()
    }
    const version = await untrustedPluginsVersion(db)
    if (version !== untrustedVersion) {
      const rows = await listUntrustedPluginRows(db)
      // One plugin that no longer passes the checks (a trusted plugin took its name) is left out, not all of them.
      const accepted: ShadePlugin[] = []
      for (const row of rows) {
        const plugin = untrustedPluginOf(row, sandbox)
        try {
          setUntrustedPlugins([...accepted, plugin], onHookError)
          accepted.push(plugin)
          reportRecovered(`untrusted:${row.name}`)
        } catch (error) {
          if (reportOnce(`untrusted:${row.name}`, `the untrusted ${row.name} plugin cannot be loaded`, error)) {
            await runtime().reportError({ source: `plugin:${row.name}`, plugin: row.name, error }, { hooks: false })
          }
        }
      }
      setUntrustedPlugins(accepted, onHookError)
      untrustedRows = rows.filter(row => accepted.some(plugin => plugin.name === row.name))
      untrustedVersion = version
    }
    step('reading the untrusted plugins')
    await refreshPluginSwitch(db)
    step('reading the switches')
    try {
      const timing = await sandbox.sync(untrustedRows.filter(row => isPluginOn(row.name)).map(row => ({ name: row.name, code: row.code })))
      steps['waiting for earlier syncs'] = timing.queuedMs
      steps['stopping processes'] = timing.stopMs
      for (const [name, ms] of Object.entries(timing.startMs)) steps[`starting ${name}`] = ms
      reportRecovered('sandbox')
    } catch (error) {
      step('the sync that failed (queue and starts)')
      if (reportOnce('sandbox', 'untrusted plugins could not start', error)) await runtime().reportError({ source: 'sandbox', error }, { hooks: false })
    }
    const warning = slowReloadWarning(cause?.action ?? 'the regular re-read of the plugins', steps)
    if (warning) log.warn(warning)
  }

  // One reload at a time (decision 0007): a reload reads the untrusted plugins and the switch, then syncs the sandbox. Two
  // at once can finish in the other order, and one that read before a change (the 5-second re-read, a message) would
  // then undo the one after it: the plugin an admin just switched on stopped again. In turn, each reads after the one
  // before it has synced.
  const reloadInTurn = oneAtATime((cause: ReloadCause | undefined, queuedMs: number) =>
    reloadUntrusted({ action: cause?.action ?? 'the regular re-read of the plugins', steps: { ...cause?.steps, 'waiting for an earlier reload': queuedMs } }))

  return {
    reload: reloadInTurn,
    /** Stops the sandbox, when it was started. */
    close: async () => {
      await sandbox?.close()
    }
  }
}
