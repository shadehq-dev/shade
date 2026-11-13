import type { ErrorReport } from '@shadestack/core/services'
import { log, loggerFor } from '@shadestack/core/services'

/*
 * Where the API process catches what fails, for the error log (decision 0019). Each capture point still writes to the
 * console, then hands the error to `report` (the runtime's `reportError`, which never throws). Kept apart from the
 * runtime so each one is tested on its own.
 */

/** Records an error in the error log. Never throws. */
export type ReportError = (report: ErrorReport) => Promise<void>

/** The hook a forwarding plugin listens to: a failure in it is only logged, or it would report itself again. */
export const FORWARDING_HOOK = 'onErrorReported'

/** The hook runner's `onError`: a plugin's hook that failed (`source: 'hook'`), with the plugin and the hook. */
export function hookFailures(report: ReportError): (plugin: string, hook: string, error: unknown) => void {
  return (plugin, hook, error) => {
    loggerFor(plugin).error(`hook ${hook} failed`, { error })
    if (hook !== FORWARDING_HOOK) void report({ source: 'hook', plugin, scope: hook, error })
  }
}

/**
 * The `Scheduler`'s `onError` (bootstrap/worker.ts): a plugin's schedule or a core job that failed, with its plugin (none for core's jobs) or the core feature it belongs to (decision 0004 point 20.6).
 * The error log keeps `source: 'job'` for both.
 */
export function jobFailures(report: ReportError, schedules: readonly { name: string, plugin?: string, feature?: string }[]): (name: string, error: unknown) => void {
  return (name, error) => {
    const schedule = schedules.find(candidate => candidate.name === name)
    const plugin = schedule?.plugin ?? null
    loggerFor(plugin ?? undefined).error(`job ${name} failed`, { error })
    void report({ source: 'job', plugin, feature: schedule?.feature ?? null, scope: name, error })
  }
}

/** The sandbox's `onCrash`: an untrusted plugin's process that stopped by itself (`source: 'sandbox'`). */
export function sandboxCrashes(report: ReportError): (plugin: string, code: number | null) => void {
  return (plugin, code) => {
    const crash = Object.assign(new Error(`The untrusted ${plugin} plugin stopped (exit code ${code ?? 'none'})`), { name: 'SandboxCrash' })
    void report({ source: 'sandbox', plugin, error: crash })
  }
}

/** How long an unhandled rejection waits for the error log before the process stops. */
export const UNHANDLED_REJECTION_WAIT_MS = 1000

/**
 * The process's `unhandledRejection` handler: logs the rejection, records it (`source: 'api'`, waiting at most
 * `waitMs`), then stops the process with exit code 1, as Node does without a handler, so the container restarts
 * instead of serving on in a state nobody planned for.
 */
export async function onUnhandledRejection(
  reason: unknown,
  report: ReportError,
  options: { exit?: (code: number) => void, waitMs?: number } = {}
): Promise<void> {
  log.error('unhandled rejection: stopping the process', { error: reason })
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    report({ source: 'api', scope: 'unhandled rejection', error: reason }).catch(() => {}),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, options.waitMs ?? UNHANDLED_REJECTION_WAIT_MS)
    })
  ])
  clearTimeout(timer)
  const exit = options.exit ?? ((code: number) => process.exit(code))
  exit(1)
}

/** The failures logged and not yet recovered from, with their messages. */
const reported = new Map<string, string>()

/**
 * Logs a recurring failure once per outage instead of on every request or re-read. True the first time, so the caller
 * can also record it in the error log. Once the guarded operation succeeds again, `reportRecovered` ends the outage and
 * the next failure is logged (and recorded) again.
 */
export function reportOnce(key: string, message: string, error: unknown): boolean {
  if (reported.has(key)) return false
  reported.set(key, message)
  log.error(message, { error })
  return true
}

/** The operation `reportOnce` guarded under `key` succeeded: the outage is over, saying so when one was logged. */
export function reportRecovered(key: string): void {
  const message = reported.get(key)
  if (message === undefined) return
  reported.delete(key)
  log.info(`recovered: ${message}`)
}
