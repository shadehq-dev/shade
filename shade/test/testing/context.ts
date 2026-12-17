import type { Actor, TeamRole } from '../../kernel/actor.ts'
import { SYSTEM_ACTOR_ID } from '../../kernel/actor.ts'
import type { ServiceContext } from '../../kernel/context.ts'
import type { Database } from '../../kernel/db/index.ts'
import { log } from '../../kernel/log.ts'
import { trace } from '../../kernel/trace.ts'
import { registerServicePortsFor, resetServicePorts, type ServicePorts } from '../../kernel/service-ports.ts'

/** A team member's actor as tests make it: the system's id, so the audit log stores no actor row, under a name. */
export function testActor(role: TeamRole = 'admin', name = 'CLI'): Actor {
  return { id: SYSTEM_ACTOR_ID, role, name }
}

/**
 * The context a test hands a service: an admin through the admin (`via: 'admin'`). `overrides` replace any of it:
 * another `actor` (or `null`), `via`, `plugin`, `vault`, and so on. A getter in `overrides` stays a getter.
 *
 * RS10f: the service ports (files, rebuild, mail, previews, the program host) are no fields of the context. An
 * override may still name one, and it is registered for the returned context instead (`registerServicePortsFor`):
 * a rebuild trigger that records its requests, a mail driver, a memory program host. Without one the kernel's
 * registry reads as absent — no files driver (reading the port throws), no rebuild trigger but a no-op one, no
 * mail override.
 */
export function testContext(db: Database, overrides: Partial<ServiceContext> & ServicePorts = {}): ServiceContext {
  // By descriptor, not by value: a getter in `overrides` (a throwing `get rebuild()`) must stay a getter, not run here.
  const { portDescriptors, restDescriptors } = splitPorts(overrides)
  const context: ServiceContext = {
    db,
    actor: testActor(),
    via: 'admin',
    log,
    trace
  }
  Object.defineProperties(context, restDescriptors)
  return registerServicePortsFor(context, Object.defineProperties({}, {
    rebuild: { value: { request: () => {}, flush: async () => {} }, enumerable: true },
    ...portDescriptors
  }) as unknown as ServicePorts)
}

/** The service-port keys, so a context literal's ports can be split off without running a getter. */
const PORT_KEYS = new Set(['files', 'rebuild', 'mail', 'previews', 'programHost'])

/** Splits a literal's property descriptors into the service ports' and the rest (getters stay getters). */
function splitPorts(literal: Partial<ServiceContext> & ServicePorts): { portDescriptors: PropertyDescriptorMap, restDescriptors: PropertyDescriptorMap } {
  const portDescriptors: PropertyDescriptorMap = {}
  const restDescriptors: PropertyDescriptorMap = {}
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(literal))) {
    (PORT_KEYS.has(key) ? portDescriptors : restDescriptors)[key] = descriptor
  }
  return { portDescriptors, restDescriptors }
}

/** Forgets the ports registered for `ctx` and the process-wide ones (between tests). */
export function clearServicePorts(): void {
  resetServicePorts()
}

/**
 * A raw context literal in a test (RS10f): the service ports the literal names (`files`, `rebuild`, `mail`, `previews`,
 * `programHost`) are registered for the returned context, not fields of it — the rest of the literal is the context.
 */
export function asTestContext(literal: Partial<ServiceContext> & ServicePorts): ServiceContext {
  const { portDescriptors, restDescriptors } = splitPorts(literal)
  return registerServicePortsFor(Object.defineProperties({} as ServiceContext, restDescriptors), Object.defineProperties({}, portDescriptors))
}
