import type { Actor, TeamRole } from '../../kernel/actor.ts'
import { SYSTEM_ACTOR_ID } from '../../kernel/actor.ts'
import type { ServiceContext } from '../../kernel/context.ts'
import type { Database } from '../../kernel/db/index.ts'
import { log } from '../../kernel/log.ts'
import { trace } from '../../kernel/trace.ts'

/** A team member's actor as tests make it: the system's id, so the audit log stores no actor row, under a name. */
export function testActor(role: TeamRole = 'admin', name = 'CLI'): Actor {
  return { id: SYSTEM_ACTOR_ID, role, name }
}

/**
 * The context a test hands a service: an admin through the admin (`via: 'admin'`), no files driver (reading `files` throws)
 * and a rebuild trigger that does nothing. `overrides` replace any of it: another `actor` (or `null`), `via`, `plugin`,
 * `mail`, `vault`, a `rebuild` that records its requests, and so on. A getter in `overrides` stays a getter.
 */
export function testContext(db: Database, overrides: Partial<ServiceContext> = {}): ServiceContext {
  const context: ServiceContext = {
    db,
    actor: testActor(),
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    log,
    trace
  }
  return Object.defineProperties(context, Object.getOwnPropertyDescriptors(overrides))
}

/** The context of the system admin (named `name`) calling through the admin. */
export function adminContext(db: Database, name = 'CLI'): ServiceContext {
  return testContext(db, { actor: testActor('admin', name) })
}
