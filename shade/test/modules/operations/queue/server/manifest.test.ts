import { describe, expect, it } from 'vitest'
import { capabilityDefinition } from '../../../../../kernel/modules/capabilities/index.ts'
import { validateModule } from '../../../../../kernel/modules/loader.ts'
import type { ShadeModule } from '../../../../../kernel/modules/define.ts'
// The queue registers its capability and the manifest part `jobs`, as loading the feature does in the API.
import '../../../../../modules/operations/queue/server/manifest.ts'

/*
 * The queue capability and the manifest part `jobs` (decision 0007 point 8.4): what the consent says, what asks again
 * on an update, and what the loader refuses. Running jobs: module-jobs.test.ts.
 */

const data = { purpose: 'Invoices to send later', personal: 'none' as const }
const queue = { retries: 3, backoffMs: 60_000, concurrency: 2 }
const plugin = (jobs: unknown, queues: Record<string, unknown>): ShadeModule => ({ name: 'odd', version: '1.0.0', description: 'Odd jobs', capabilities: { queue: { queues, data } }, jobs } as never)

describe('the queue capability', () => {
  const definition = capabilityDefinition('queue')!

  it('says each job\'s tries and how many run at once', () => {
    expect(definition.words!({ queues: { invoice: queue, sync: { ...queue, retries: 0, concurrency: 1 } }, data })).toEqual(['invoice: 3 retries, 2 at a time', 'sync: 0 retries, 1 at a time'])
  })

  it('asks again when an update gives a job more tries or more at once, not for fewer or a new job', () => {
    const before = { queues: { invoice: queue }, data }
    expect(definition.wider!(before, { queues: { invoice: { ...queue, retries: 5, concurrency: 4 } }, data })).toEqual(['invoice retries 3 → 5', 'invoice concurrency 2 → 4'])
    expect(definition.wider!(before, { queues: { invoice: { ...queue, retries: 1, concurrency: 1, backoffMs: 1000 } }, data })).toEqual([])
    // A new job's own lines show on the consent already (`lines`); it grows nothing that was given.
    expect(definition.wider!(before, { queues: { invoice: queue, sync: { ...queue, retries: 20 } }, data })).toEqual([])
  })

  it('asks again when what the jobs keep grows', () => {
    const before = { queues: { invoice: queue }, data }
    expect(definition.wider!(before, { queues: { invoice: queue }, data: { purpose: 'Invoices to send later', personal: 'user' } }).length).toBeGreaterThan(0)
  })
})

describe('the manifest part jobs', () => {
  const run = async () => {}

  it('refuses jobs that are not a list', () => {
    expect(() => validateModule(plugin({ invoice: run }, { invoice: queue }))).toThrow('jobs must be a list of { name, run }')
  })

  it('refuses parameters in the capability for a job the manifest does not have', () => {
    expect(() => validateModule(plugin([{ name: 'invoice', run }], { invoice: queue, refund: queue }))).toThrow('capabilities.queue.queues names "refund", which is not one of the manifest\'s jobs')
  })

  it('takes jobs that each have their parameters', () => {
    expect(() => validateModule(plugin([{ name: 'invoice', run, giveUp: run }], { invoice: queue }))).not.toThrow()
  })
})
