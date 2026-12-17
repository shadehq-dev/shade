/**
 * What a console command acts with: the database and an actor, `via: 'cli'`, so its changes are audited as the
 * console's. Storage and site rebuilds are not available outside the API (RS10f: the service ports are registered
 * with the kernel, not fields of the context): a command that needs one passes it in `extra`, and a service that
 * needs one the command did not pass says so.
 */
import { actingAs, registerServicePorts, rootContext, SYSTEM_ACTOR_ID, type FilesDriver, type RebuildTrigger, type ServiceContext } from '@shadestack/core/services'
import type { Database } from '@shadestack/core/db'
import type { Actor } from '@shadestack/core/schema'

/** The console as an admin with no row of its own (`create-admin`'s actor): its changes are audited as `CLI`. */
export const CONSOLE_ACTOR: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }

const unavailable = (what: string, command: string) => () => {
  throw new Error(`${what} is not available in ${command}`)
}

/** The service ports a console command may pass besides the context's own fields: storage, a rebuild trigger. */
export interface ConsolePorts {
  files?: FilesDriver
  rebuild?: RebuildTrigger
}

/**
 * A service context for `command` on the pool `db`, acting as `actor`; `extra` adds what the command needs besides (a
 * vault, and the service ports it uses). Made by the kernel (`rootContext`, whose handle runs as the kernel), then
 * acting as `actor` (`actingAs`): who acts is recorded by the kernel, never set on the context by hand. The ports
 * `extra` names are registered with the kernel for the process, so services read them as anywhere else (RS10f).
 */
export function consoleContext(
  db: Database,
  command: string,
  actor: Actor = CONSOLE_ACTOR,
  extra: Partial<Omit<ServiceContext, 'db' | 'actor' | 'plugin' | 'log' | 'trace'>> & ConsolePorts = {}
): ServiceContext {
  const { files, rebuild, ...rest } = extra
  const unavailableFiles: FilesDriver = {
    put: unavailable('Storage', command),
    get: unavailable('Storage', command),
    delete: unavailable('Storage', command),
    exists: unavailable('Storage', command),
    url: unavailable('Storage', command)
  }
  registerServicePorts({
    files: files ?? unavailableFiles,
    rebuild: rebuild ?? { request: unavailable('Rebuild', command), flush: async () => { throw new Error(`Rebuild is not available in ${command}`) } }
  })
  return actingAs(rootContext(db, `console ${command}`, rest), actor)
}
