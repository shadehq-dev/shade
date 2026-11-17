import { asPlugin, type ServiceContext } from '../../../kernel/context.ts'
import { log } from '../../../kernel/log.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import type { ReportedError } from '../../../kernel/ports.ts'
import type { ErrorGroup } from '../shared/errors.ts'

/*
 * Where a stored error goes besides the error log (decision 0019 point 11.5, and its answer of 11 November 2026): the
 * forwarding plugin first, when one is on and loaded, else the `ErrorReporter` port (`SHADE_ERROR_REPORTING_DSN`). An
 * error goes once, and never nowhere while a DSN is set. Nothing here waits for the caller or throws into it.
 */

/** How long a forwarding plugin or the port has to send one error. */
export const ERROR_SEND_TIMEOUT_MS = 5000
/** A failing send is logged at most this often (a down endpoint would otherwise log every error). */
const WARN_EVERY_MS = 60_000

/**
 * What a forwarding plugin answers: it sent the error on; it keeps it in the instance by its admin's settings (a
 * browser's error kept in, a sample left out: the port sends nothing either, decision 0019 point 11.5); or it leaves it
 * to the port.
 */
export type ErrorForwardAnswer = 'sent' | 'kept' | 'declined'

/** The function a trusted plugin offers as `errorForwarding.forward` (manifest.ts). */
export type ErrorForwarder = (ctx: ServiceContext, error: ReportedError) => Promise<ErrorForwardAnswer>

const forwarders = new Map<string, ErrorForwarder>()

/** Registers the plugin's forwarder; one plugin only. */
export function registerErrorForwarder(plugin: string, forward: ErrorForwarder): void {
  if (forwarders.size && !forwarders.has(plugin)) throw new Error(`Errors are already forwarded by "${[...forwarders.keys()][0]}"`)
  forwarders.set(plugin, forward)
}

/** Forgets a plugin's forwarder (the plugin loader's reset before it loads again). */
export function unregisterErrorForwarder(plugin: string): void {
  forwarders.delete(plugin)
}

const lastWarned = new Map<string, number>()

function warnOnce(key: string, message: string, error: unknown): void {
  const now = Date.now()
  if (now - (lastWarned.get(key) ?? 0) < WARN_EVERY_MS) return
  lastWarned.set(key, now)
  log.warn(message, { error })
}

/** Rejects after the time limit; the timer never keeps the process alive. */
function within<T>(work: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${ERROR_SEND_TIMEOUT_MS} ms`)), ERROR_SEND_TIMEOUT_MS)
    timer.unref?.()
  })
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

/** The scrubbed fields of a stored group that may leave the instance. */
export function reportedError(group: ErrorGroup, occurrence: ReportedError['occurrence']): ReportedError {
  return {
    groupId: group.id,
    source: group.source,
    level: group.level,
    plugin: group.plugin,
    name: group.name,
    message: group.message,
    stack: group.stack,
    requestId: group.requestId,
    version: group.version,
    release: group.release,
    reported: group.reported,
    occurrence
  }
}

/** Forgets when failures were last logged (tests). */
export function resetErrorForwardingWarnings(): void {
  lastWarned.clear()
}

/**
 * Sends a stored error on, unawaited: the forwarding plugin (on and loaded) first with a time limit; its `'sent'` or
 * `'kept'` ends it. `'declined'`, a throw or a timeout leaves it to the port's `send` (if a DSN is set). Browser errors go nowhere
 * unless the operator allowed them (`browserErrors`), plugin and port alike. A failure is logged (not recorded again)
 * and dropped. Never throws.
 */
export function reportOutside(ctx: ServiceContext, group: ErrorGroup, occurrence: ReportedError['occurrence']): void {
  try {
    const port = ctx.errorReporter
    if (group.reported === 'browser' && !port?.browserErrors) return
    const [plugin, forward] = [...forwarders.entries()][0] ?? []
    const forwarding = plugin && forward && isPluginOn(plugin) ? { plugin, forward } : null
    const send = port?.send
    if (!forwarding && !send) return
    const error = reportedError(group, occurrence)
    void (async () => {
      if (forwarding) {
        try {
          const answer = await within(Promise.resolve().then(() => forwarding.forward(asPlugin(ctx, forwarding.plugin), error)), 'The forwarding plugin')
          if (answer === 'sent' || answer === 'kept') return
        } catch (failure) {
          warnOnce(`plugin:${forwarding.plugin}`, `the forwarding plugin ${forwarding.plugin} failed; the error goes through the port`, failure)
        }
      }
      if (!send) return
      try {
        await within(Promise.resolve().then(() => send(error)), 'Sending the error')
      } catch (failure) {
        warnOnce('port', 'could not send an error to the error reporting endpoint', failure)
      }
    })()
  } catch (failure) {
    warnOnce('dispatch', 'could not pass an error on', failure)
  }
}
