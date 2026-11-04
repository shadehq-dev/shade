import { describe, expect, it } from 'vitest'
import { coreSchedules } from './core'

describe('core\'s schedules (review kernel 3)', () => {
  it('are registered by their features, each once, for the worker to run', () => {
    const names = coreSchedules({ db: undefined as never }).map(schedule => schedule.name).sort()
    expect(names).toEqual(expect.arrayContaining(['errors.alerts', 'publishing.schedules']))
    expect(names.length).toBeGreaterThanOrEqual(8)
    expect(new Set(names).size).toBe(names.length)
  })
})
