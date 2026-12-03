/**
 * What a console command acts with: the database and an actor, `via: 'cli'`, so its changes are audited as the
 * console's. Storage and site rebuilds are not available outside the API: a service that needs one says so.
 */
import { actingAs, rootContext, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import type { Database } from '@shadestack/core/db'
import type { Actor } from '@shadestack/core/schema'

/** The console as an admin with no row of its own (`create-admin`'s actor): its changes are audited as `CLI`. */
export const CONSOLE_ACTOR: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }

const unavailable = (what: string, command: string) => () => {
  throw new Error(`${what} is not available in ${command}`)
}

/**
 * A service context for `command` on the pool `db`, acting as `actor`; `extra` adds what the command needs besides (a
 * vault). Made by the kernel (`rootContext`, whose handle runs as the kernel), then acting as `actor` (`actingAs`):
 * who acts is recorded by the kernel, never set on the context by hand.
 */
export function consoleContext(
  db: Database,
  command: string,
  actor: Actor = CONSOLE_ACTOR,
  extra: Partial<Omit<ServiceContext, 'db' | 'actor' | 'plugin' | 'log' | 'trace'>> = {}
): ServiceContext {
  const ports = Object.defineProperties({}, {
    files: { get: unavailable('Storage', command), enumerable: true },
    rebuild: { get: unavailable('Rebuild', command), enumerable: true },
    ...Object.getOwnPropertyDescriptors(extra)
  }) as Partial<ServiceContext>
  return actingAs(rootContext(db, `console ${command}`, ports), actor)
}
