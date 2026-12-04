import {
  listUntrustedModuleRows,
  log,
  refreshInstalledModuleSwitch,
  stopUntrustedModule,
  untrustedModuleOf,
  untrustedModulesVersion
} from '@shadestack/core/services'
import { isInstalledModuleOn, setUntrustedModules, type ShadeModule } from '@shadestack/core/installed'
import { baseContext } from '../http/context.ts'
import { SandboxHost, slowReloadWarning } from '../sandbox/host.ts'
import { reportOnce, reportRecovered, sandboxCrashes, type ReportError } from './capture.ts'
import { oneAtATime } from './one-at-a-time.ts'
import type { Runtime } from './runtime.ts'

/** What asked for a reload of the untrusted modules, and how long its own steps before it took (in milliseconds). */
export interface ReloadCause {
  action: string
  steps?: Record<string, number>
}

/**
 * Where a reload of the untrusted modules is when it tells its listeners: `switched` once the modules and their
 * switches are read, before the sandbox stops what is off or gone; `synced` once the sandbox started what is on.
 */
export type UntrustedReloadStage = 'switched' | 'synced'

/**
 * The untrusted modules' sync with the sandbox (decision 0011): reads them and the switch from Postgres and brings the
 * sandbox in line. `runtime` is read when a reload runs, as it is made after this.
 */
export function createUntrustedSync(runtime: () => Runtime, report: ReportError) {
  let sandbox: SandboxHost | undefined
  let untrustedVersion: string | undefined
  let untrustedRows: Awaited<ReturnType<typeof listUntrustedModuleRows>> = []
  const listeners = new Set<(stage: UntrustedReloadStage) => void>()
  const tell = (stage: UntrustedReloadStage) => {
    for (const listener of listeners) {
      try {
        listener(stage)
      } catch (error) {
        log.error('a listener of the untrusted plugins\' reload failed', { error })
      }
    }
  }

  /** One reload of the untrusted modules (`reloadUntrustedModules`, which queues them). */
  async function reloadUntrusted(cause?: ReloadCause): Promise<void> {
    const { config, db } = runtime()
    // Over its CPU or memory cap, a module is stopped and switched off for every process (decision 0011).
    sandbox ??= new SandboxHost(baseContext(runtime(), 'api'), {
      limits: { memoryMb: config.SANDBOX_MEMORY_MB, cpuPercent: config.SANDBOX_CPU_PERCENT },
      ...(config.SHADE_WORKERD_PATH ? { workerdPath: config.SHADE_WORKERD_PATH } : {}),
      onLimit: async (name, reason) => {
        await stopUntrustedModule(baseContext(runtime(), 'cli'), name, reason)
        await runtime().reloadUntrustedModules({ action: `stopping ${name} over its limits` })
      },
      onCrash: sandboxCrashes(report)
    })
    const steps: Record<string, number> = { ...cause?.steps }
    let at = Date.now()
    const step = (name: string) => {
      steps[name] = Date.now() - at
      at = Date.now()
    }
    const version = await untrustedModulesVersion({ db })
    if (version !== untrustedVersion) {
      const rows = await listUntrustedModuleRows({ db })
      // One module that no longer passes the checks (a trusted module took its name) is left out, not all of them.
      const accepted: ShadeModule[] = []
      for (const row of rows) {
        try {
          // Throws for a stored package that no longer passes its own checks (a schedule that runs too often).
          const plugin = untrustedModuleOf(row, sandbox)
          setUntrustedModules([...accepted, plugin])
          accepted.push(plugin)
          reportRecovered(`untrusted:${row.name}`)
        } catch (error) {
          if (reportOnce(`untrusted:${row.name}`, `the untrusted ${row.name} plugin cannot be loaded`, error)) {
            await runtime().reportError({ source: `package:${row.name}`, plugin: row.name, error })
          }
        }
      }
      setUntrustedModules(accepted)
      untrustedRows = rows.filter(row => accepted.some(plugin => plugin.name === row.name))
      untrustedVersion = version
    }
    step('reading the untrusted plugins')
    await refreshInstalledModuleSwitch({ db })
    step('reading the switches')
    // The worker calls off the schedules of modules switched off or removed before their sandbox stops (decision 0011 point 20).
    tell('switched')
    try {
      const timing = await sandbox.sync(untrustedRows.filter(row => isInstalledModuleOn(row.name)).map(row => ({ name: row.name, code: row.code })))
      steps['waiting for earlier syncs'] = timing.queuedMs
      steps['stopping processes'] = timing.stopMs
      for (const [name, ms] of Object.entries(timing.startMs)) steps[`starting ${name}`] = ms
      reportRecovered('sandbox')
    } catch (error) {
      step('the sync that failed (queue and starts)')
      if (reportOnce('sandbox', 'untrusted plugins could not start', error)) await runtime().reportError({ source: 'sandbox', error })
    }
    // ...and starts the schedules of those switched on once their sandbox runs.
    tell('synced')
    const warning = slowReloadWarning(cause?.action ?? 'the regular re-read of the plugins', steps)
    if (warning) log.warn(warning)
  }

  // One reload at a time (decision 0011): a reload reads the untrusted modules and the switch, then syncs the sandbox. Two
  // at once can finish in the other order, and one that read before a change (the 5-second re-read, a message) would
  // then undo the one after it: the module an admin just switched on stopped again. In turn, each reads after the one
  // before it has synced.
  const reloadInTurn = oneAtATime((cause: ReloadCause | undefined, queuedMs: number) =>
    reloadUntrusted({ action: cause?.action ?? 'the regular re-read of the plugins', steps: { ...cause?.steps, 'waiting for an earlier reload': queuedMs } }))

  return {
    reload: reloadInTurn,
    /** Calls `listener` at each stage of every reload from now on (`UntrustedReloadStage`); returns a function that stops it. */
    follow: (listener: (stage: UntrustedReloadStage) => void): (() => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** Stops the sandbox, when it was started. */
    close: async () => {
      await sandbox?.close()
    }
  }
}
