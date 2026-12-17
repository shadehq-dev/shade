import type { RebuildTrigger } from '../../../../kernel/ports.ts'
import { rebuildPort } from '../../../../kernel/service-ports.ts'

/**
 * The rebuild port as the delivery front door hands it out (RS10f): the kernel-registered trigger. `ctx` when the
 * caller has one: a port registered for that context (a transaction's deferred rebuilds, a rebuild target's no-op
 * port) wins over the process-wide one.
 */
export function rebuildPortNow(ctx?: object): RebuildTrigger {
  const port = rebuildPort(ctx)
  if (!port) throw new Error('No rebuild trigger is registered with the kernel: the API\'s bootstrap registers it at start')
  return port
}

/** The registered trigger, or a no-op one when none is registered (checks that only ask whether this process builds). */
const noPort: RebuildTrigger = { request: () => {}, flush: async () => {} }
export function rebuildPortQuiet(ctx?: object): RebuildTrigger {
  return rebuildPort(ctx) ?? noPort
}
