import type { Database } from '../db/index.ts'
import type { BackgroundSchedule } from '../modules/loader.ts'

/*
 * Core's own timed work (review kernel 3): each feature registers its schedule where it lives, at import
 * (`registerCoreSchedule`), and the worker runs them all (`coreSchedules`), instead of a list kept by hand in the API.
 * A schedule that needs the API's own pool is registered as a function of it.
 */

/** What the worker gives a schedule that is built at start. */
export interface CoreScheduleEnvironment {
  /** The API's own pool, not a run's transaction: for work that commits by itself before it tells anyone. */
  db: Database
}

type CoreSchedule = BackgroundSchedule | ((environment: CoreScheduleEnvironment) => BackgroundSchedule)

const registered: CoreSchedule[] = []

/** Registers one of core's schedules (a feature's `server/` at import). */
export function registerCoreSchedule(schedule: CoreSchedule): void {
  registered.push(schedule)
}

/** Core's schedules, built for this worker. Two with one name are refused: a run's lease is held by its name. */
export function coreSchedules(environment: CoreScheduleEnvironment): BackgroundSchedule[] {
  const schedules = registered.map(schedule => (typeof schedule === 'function' ? schedule(environment) : schedule))
  const names = new Set<string>()
  for (const { name } of schedules) {
    if (names.has(name)) throw new Error(`Two of core's schedules are named ${name}`)
    names.add(name)
  }
  return schedules
}
