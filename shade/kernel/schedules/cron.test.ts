import { describe, it } from 'vitest'

/*
 * Cron schedules (decision 0010 point 17; plugin platform design §4.8, §8). Scaffold (Phase 3): the cases as `it.todo`,
 * filled in with `cron.ts` and croner 10.0.1.
 */

describe('parseCron and nextRun', () => {
  it.todo('finds the next run in Europe/Amsterdam across both clock changes, once each')
  it.todo('refuses six fields, seconds and unknown names')
})
