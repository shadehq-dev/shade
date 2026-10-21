import { describe, it } from 'vitest'

/*
 * The scheduler (decision 0010 points 16 and 17; plugin platform design §4.8, §8). Scaffold (Phase 3): the cases as
 * `it.todo`, filled in with `scheduler.ts`.
 */

describe('Scheduler', () => {
  it.todo('runs a schedule once per due time across workers')
  it.todo('skips a tick while the previous run goes on')
  it.todo('skips schedules of plugins that are off')
  it.todo('aborts a run whose lease is lost')
})
