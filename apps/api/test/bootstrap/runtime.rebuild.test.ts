import { describe, expect, it } from 'vitest'
import { buildsHere, REBUILD_LEASE } from '../../../../shade/kernel/rebuild-lease.ts'
import { memoryRedis } from '../testing/redis.ts'
import { roleRuntime } from '../testing/runtime.ts'

/*
 * The runtime's rebuild trigger and the rebuild lease (decision 0014 point 6): a worker's trigger takes the lease on its
 * Redis when asked, under this process's name, and the runtime gives it back as it closes, so the next worker claims
 * the rebuild's deliveries at once.
 */

describe('the runtime\'s rebuild lease', () => {
  it('is taken by a worker\'s trigger and given back when the runtime closes', async () => {
    const redis = memoryRedis()
    const worker = roleRuntime('worker', { redis })
    const other = roleRuntime('worker', { redis })
    expect(await buildsHere(worker.rebuild)).toBe(true)
    expect((await redis.ports.leases.holderOf(REBUILD_LEASE))?.holder).toMatch(/:\d+:[0-9a-f]{6}$/)
    expect(await buildsHere(other.rebuild)).toBe(false)
    await worker.close()
    expect(await redis.ports.leases.holderOf(REBUILD_LEASE)).toBeNull()
    expect(await buildsHere(other.rebuild)).toBe(true)
    await other.close()
  })
})
