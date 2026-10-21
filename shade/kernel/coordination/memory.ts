import type { CoordinationPorts } from '../ports'

/*
 * The ports for work in flight in memory (decision 0003 point 3), for tests and core's unit tests: the same semantics
 * as the Redis driver (`apps/api/src/redis/driver.ts`), with a clock a test can drive. One contract suite
 * (`contract.ts`) runs against both.
 *
 * Scaffold (plugin platform, Phase 3): the signature only.
 */

/** A clock a test can drive. */
export interface CoordinationClock {
  now(): number
  setTimeout: typeof setTimeout
  clearTimeout: typeof clearTimeout
}

/** The five ports (leases, queue, messages, counters, cache) in memory, for one test. */
export function memoryCoordination(clock?: CoordinationClock): CoordinationPorts {
  void clock
  // TODO(Dimitri): In-memory with an injectable clock; same semantics as Redis (NX, TTL, compare-and-delete, tokens)
  // (plugin platform design §4.2, §4.5).
  throw new Error('Not built yet: memoryCoordination')
}
