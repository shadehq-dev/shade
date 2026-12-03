/**
 * What a console command acts with: the database and an actor, `via: 'cli'`, so its changes are audited as the
 * console's. Storage and site rebuilds are not available outside the API: a service that needs one says so.
 */
import { bindPrincipal, log, SYSTEM_ACTOR_ID, trace, type ServiceContext } from '@shadestack/core/services'
import type { Actor } from '@shadestack/core/schema'

/** The console as an admin with no row of its own (`create-admin`'s actor): its changes are audited as `CLI`. */
export const CONSOLE_ACTOR: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }

const unavailable = (what: string, command: string) => () => {
  throw new Error(`${what} is not available in ${command}`)
}

/** A service context for `command`, acting as `actor`; `extra` adds what the command needs besides (a vault). */
export function consoleContext(
  db: ServiceContext['db'],
  command: string,
  actor: Actor = CONSOLE_ACTOR,
  extra: Partial<ServiceContext> = {}
): ServiceContext {
  // Who acts is recorded by the kernel (`bindPrincipal`), never set on the context by hand.
  return bindPrincipal({
    db,
    actor: null,
    via: 'cli',
    get files(): never {
      return unavailable('Storage', command)()
    },
    get rebuild(): never {
      return unavailable('Rebuild', command)()
    },
    log,
    trace,
    ...extra
  }, actor)
}
