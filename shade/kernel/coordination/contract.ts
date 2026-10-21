import { describe, it } from 'vitest'
import type { CoordinationPorts } from '../ports'

/*
 * The contract every implementation of the ports for work in flight keeps (decision 0003 point 3): run on the memory
 * ports (`memory.ts`, unit) and on the Redis driver (`apps/api/src/redis/driver.ts`, in the db project). For tests only.
 *
 * Scaffold (plugin platform, Phase 3): the cases as `it.todo`; `make` is not called yet.
 */

/** Registers the contract's cases for one implementation; `make` gives fresh ports for each case. */
export function coordinationContract(name: string, make: () => CoordinationPorts | Promise<CoordinationPorts>): void {
  void make
  // TODO(Dimitri): each case makes its ports with `make` and checks them (plugin platform design §4.2, §4.5, §8).
  describe(`the leases of ${name}`, () => {
    it.todo('gives a lease to one holder at a time')
    it.todo('lets another holder take over after the lease expires')
    it.todo('renews and releases only for the holder')
    it.todo('raises the fencing token on every new holder')
    it.todo('aborts lost when a renewal fails')
  })
}
