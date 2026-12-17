import { ConnectionLimitError, ConnectionManager, type ConnectionLimiter, type ConnectionTimings, type WebSocketConnector } from '../../../../kernel/connections.ts'
import { moduleOfContext, type ServiceContext } from '../../../../kernel/context.ts'
import { forbidden, refusedModule } from '../../../../kernel/errors.ts'
import { countOutboundCall } from '../../../../kernel/outbound-limit.ts'
import { OutboundRefusal, hostOf, type OutboundVerdict } from '../../../../kernel/outbound.ts'
import type { Connection, ConnectionOptions, ConnectionStatus, Connections } from '../../../../kernel/ports.ts'
import { connectionRefusal } from '../../../../kernel/modules/capabilities/index.ts'
import { span } from '../../../../kernel/trace.ts'
import { recordPermissionRefusal } from '../../../errors/errors/server/index.ts'
import { activeCapabilityParams } from './capabilities.ts'
import { isDeclaredHost, networkSeams } from './network.ts'
import { outboundLimitOf } from './outbound-limits.ts'

/*
 * `ctx.connections` (decision 0014 point 13): the long-lived connections of a trusted module's process, `wss://` WebSockets and
 * `https://` streams, under the `streams` of the module's `network`
 * capability (decision 0002 point 9.5). The transports, limits, backoff and reconnecting are
 * the kernel's (`kernel/connections.ts`); here is what only the module manager knows: which hosts the module declared and
 * the admin agreed to, read at every attempt (so a withdrawn capability or host refuses the next reconnect), and the
 * refusal in the capability's words, counted for the module (`module_refusals`) whether the module catches it or not.
 *
 * Only a process's context has it (`withProcessConnections`): routes, schedules, thread tasks and the sandbox do not, so
 * a connection is never held by something that ends in seconds or multiplies per container role.
 */

/** The stream rules for one address: its protocol and host declared (`wss://feed.example.com`), the default port. */
export function connectionVerdict(url: URL, hosts: readonly string[]): OutboundVerdict {
  const declared = hosts.filter(entry => entry.startsWith(`${url.protocol}//`)).map(entry => entry.slice(url.protocol.length + 2))
  if (!isDeclaredHost(url.hostname, declared)) return { allow: false, reason: 'host' }
  if (url.port !== '') return { allow: false, reason: 'port' }
  return { allow: true }
}

/** What a process's context carries: the port, and what the thread needs to close and show them. */
export interface ModuleConnections extends Connections {
  closeAll(): Promise<void>
  statuses(): ConnectionStatus[]
}

interface ModuleConnectionsOptions {
  /** The module's open count, shared by its processes' threads (default: this thread's own). */
  limiter?: ConnectionLimiter
  /** Every change of the connections' states (the thread tells the supervisor). */
  onChange?: (statuses: ConnectionStatus[]) => void
  /** Opens WebSockets: the API's client (`apps/api/src/threads/websocket-client.ts`). Without it only streams open. */
  webSocket?: WebSocketConnector
  /** Tests shorten the times. */
  timings?: Partial<ConnectionTimings>
}

/** The connections of the module core made `ctx` for. */
export function moduleConnections(ctx: ServiceContext, options: ModuleConnectionsOptions = {}): ModuleConnections {
  const plugin = moduleOfContext(ctx)
  if (!plugin) throw forbidden({ key: 'packages.errors.fetchNeedsContext' }, 'ctx.connections is for a plugin: give it the context SHADE gave the plugin')

  const authorize = async (url: URL): Promise<OutboundVerdict> => {
    try {
      const params = await activeCapabilityParams(ctx, 'network') as { streams?: readonly string[] } | null
      return connectionVerdict(url, params?.streams ?? [])
    } catch (error) {
      // The capability is not active (switched off, withdrawn, not declared): nothing is declared.
      if (refusedModule(error) !== plugin) throw error
      return { allow: false, reason: 'host' }
    }
  }
  const manager = new ConnectionManager({
    ...networkSeams(),
    authorize,
    // Each attempt, the first and every reconnect, counts against the module's limit for the host (decision 0011 point 13).
    onAttempt: async url => countOutboundCall(`package:${plugin}`, url, await outboundLimitOf(ctx, plugin)),
    ...(options.limiter ? { limiter: options.limiter } : {}),
    ...(options.onChange ? { onChange: options.onChange } : {}),
    ...(options.timings ? { timings: options.timings } : {}),
    ...(options.webSocket ? { webSocket: options.webSocket } : {}),
    onHandlerError: error => ctx.log.error('a connection handler failed', { error })
  })

  return {
    async open(url: string | URL, given: ConnectionOptions): Promise<Connection> {
      try {
        return await span('ctx.connections.open', { plugin, host: hostOf(url) }, () => manager.open(url, given))
      } catch (error) {
        if (error instanceof ConnectionLimitError) throw forbidden(`The ${plugin} plugin already holds ${error.limit} connections, the most it may`)
        if (!(error instanceof OutboundRefusal)) throw error
        await recordPermissionRefusal(ctx, { kind: 'package', plugin, action: 'capability.network', reason: error.reason, via: ctx.via })
        throw forbidden(connectionRefusal(plugin, error.target, error.reason))
      }
    },
    closeAll: () => manager.closeAll(),
    statuses: () => manager.statuses()
  }
}

/**
 * `ctx` with `connections`, lazily (a process that never opens one makes nothing): for the context of a module's process,
 * in its worker thread and in `runProcessOnce`. Set on the module's own context only, never on one other modules' code
 * may inherit.
 */
export function withProcessConnections<C extends ServiceContext>(ctx: C, options: ModuleConnectionsOptions = {}): { ctx: C, closeAll: () => Promise<void> } {
  let made: ModuleConnections | undefined
  Object.defineProperty(ctx, 'connections', { enumerable: true, get: () => (made ??= moduleConnections(ctx, options)) })
  return {
    ctx,
    closeAll: async () => {
      await made?.closeAll()
    }
  }
}
