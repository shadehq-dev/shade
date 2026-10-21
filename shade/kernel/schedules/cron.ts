/*
 * Cron schedules (decision 0010 point 17): five fields (minute, hour, day of month, month, day of week) with `*`, lists,
 * ranges and steps; no seconds and no `@yearly` aliases. The next run time comes from the `croner` library (10.0.1,
 * added with the cron schedules pull request, not before); it only computes when a schedule is next due, the
 * `Scheduler` and its leases decide who runs it.
 *
 * Scaffold (plugin platform, Phase 3): the types and signatures; imports nothing from croner yet.
 */

/** A parsed cron expression: the five fields as written, checked. */
export interface CronSchedule {
  /** The expression as written, normalised to single spaces. */
  expression: string
  minute: string
  hour: string
  dayOfMonth: string
  month: string
  dayOfWeek: string
}

/** Parses a five-field cron expression; throws with a plain message for six fields, seconds or unknown names. */
export function parseCron(expr: string): CronSchedule {
  void expr
  // TODO(Dimitri): 5 fields; next run through `croner` 10.0.1 in the schedule's time zone (PR 7); the clock-change rules
  // of §4.8 (plugin platform design §4.8).
  throw new Error('Not built yet: parseCron')
}

/**
 * The first time after `after` the schedule is due, in its time zone (IANA). In the autumn clock change a time that
 * occurs twice runs once (the first); in the spring change a time that doesn't exist runs at the first valid minute
 * after it.
 */
export function nextRun(cron: CronSchedule, timeZone: string, after: Date): Date {
  void [cron, timeZone, after]
  // TODO(Dimitri): 5 fields; next run through `croner` 10.0.1 in the schedule's time zone (PR 7); the clock-change rules
  // of §4.8 (plugin platform design §4.8).
  throw new Error('Not built yet: nextRun')
}
