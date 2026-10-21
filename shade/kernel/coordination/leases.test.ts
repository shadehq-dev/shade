import { coordinationContract } from './contract'
import { memoryCoordination } from './memory'

/*
 * The leases' contract (decision 0003 point 3; plugin platform design §4.5, §8), on the memory ports. The same suite
 * runs on the Redis driver in the db project once it is built. Scaffold (Phase 3): the cases are `it.todo`
 * (`contract.ts`).
 */

coordinationContract('the memory ports', () => memoryCoordination())
