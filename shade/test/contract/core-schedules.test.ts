import { describe, expect, it } from 'vitest'
import { coreSchedules } from '../../exports/core.ts'

describe('core\'s schedules (review kernel 3)', () => {
  it('are registered by their features, each once, for the worker to run', () => {
    const names = coreSchedules({ db: undefined as never }).map(schedule => schedule.name).sort()
    expect(names).toEqual(expect.arrayContaining(['errors.alerts', 'content-delivery.build-hooks.sweep']))
    // Email's retries and notify's planned messages are jobs on the queue (decision 0003 point 8), no schedules of their own.
    expect(names).not.toEqual(expect.arrayContaining(['email.retry']))
    expect(names).not.toContain('notify.send')
    expect(names.length).toBeGreaterThanOrEqual(6)
    expect(new Set(names).size).toBe(names.length)
  })
})
