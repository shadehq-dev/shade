import { Cron } from 'croner'

/*
 * Cron schedules (decision 0013 point 13; module platform design §4.8): five fields (minute, hour, day of month, month,
 * day of week) with `*`, lists, ranges and steps, and the three-letter names of months and days. No seconds, no
 * `@daily` aliases and none of the extensions some cron dialects add (`L`, `W`, `#`, `?`).
 *
 * The next run time comes from the `croner` library (exactly 11.0.0), in the schedule's time zone through Node's `Intl`.
 * It only works out when a schedule is next due; the `Scheduler` and its leases decide who runs it. On the nights the
 * clocks change (§4.8):
 * - in the autumn, a time that occurs twice runs once: the first time (croner's own behaviour for one hour and one
 *   minute; croner runs other expressions on both occurrences, and `nextRun` skips the second);
 * - in the spring, a time that doesn't exist runs at the first valid minute after it: the minute the clocks jump to
 *   (croner does so for one hour and one minute, and may skip it otherwise; `nextRun` runs it at the jump). Several
 *   such times in one gap are one run.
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

/** Each field's name in messages, its smallest and largest number, and the names it takes. */
const FIELDS = [
  { key: 'minute', label: 'minute', min: 0, max: 59 },
  { key: 'hour', label: 'hour', min: 0, max: 23 },
  { key: 'dayOfMonth', label: 'day of month', min: 1, max: 31 },
  { key: 'month', label: 'month', min: 1, max: 12, names: ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] },
  // 0 and 7 are both Sunday.
  { key: 'dayOfWeek', label: 'day of week', min: 0, max: 7, names: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] }
] as const

const FIVE_FIELDS = 'five fields: minute, hour, day of month, month and day of week (0 3 * * * is 03:00 every day)'

/** One item of a field's list: `*`, a value or a range, with an optional step after `*` or a range. */
const ITEM = /^(?:(\*)|([a-z0-9]+)(?:-([a-z0-9]+))?)(?:\/(\d+))?$/

/** The extensions of other cron dialects: `?`, `5#2` (the second Friday), `L` (the last day), `15W`, `LW`, `5L`. */
const EXTENSION = /[?#]|^(?:l|lw|\d+w|\d+l|l-\d+)$/

/** A field's value (a number, or a name where the field has names), or a problem. */
function valueOf(field: typeof FIELDS[number], text: string): number | string {
  if (/^\d+$/.test(text)) {
    const value = Number(text)
    return value < field.min || value > field.max ? `${value} is outside the ${field.label} field (${field.min} to ${field.max})` : value
  }
  const names: readonly string[] = 'names' in field ? field.names : []
  const index = names.indexOf(text)
  if (index === -1) return names.length ? `unknown name "${text}" in the ${field.label} field (${names.join(', ')})` : `"${text}" is not a number in the ${field.label} field`
  return field.key === 'month' ? index + 1 : index
}

/** What is wrong with one field, or null. */
function fieldProblem(field: typeof FIELDS[number], text: string): string | null {
  for (const item of text.toLowerCase().split(',')) {
    if (EXTENSION.test(item)) return `"${item}" in the ${field.label} field is an extension SHADE's cron leaves out (L, W, # and ? are not supported): use *, lists, ranges and steps`
    const match = ITEM.exec(item)
    if (!match) {
      if (/^\d+\/\d+$/.test(item)) return `"${item}" in the ${field.label} field: a step goes after * or a range (*/${item.split('/')[1]} or ${item.split('/')[0]}-${field.max}/${item.split('/')[1]})`
      return `"${item}" in the ${field.label} field is not *, a value, a range or a step`
    }
    const [, star, from, to, step] = match
    if (step !== undefined && !star && to === undefined) return `"${item}" in the ${field.label} field: a step goes after * or a range (*/${step} or ${from}-${field.max}/${step})`
    if (step !== undefined && Number(step) < 1) return `"${item}" in the ${field.label} field: a step is at least 1`
    if (star) continue
    const low = valueOf(field, from!)
    if (typeof low === 'string') return low
    if (to === undefined) continue
    const high = valueOf(field, to)
    if (typeof high === 'string') return high
    if (low > high) return `"${item}" in the ${field.label} field runs backwards: write the smaller value first`
  }
  return null
}

/**
 * Parses a five-field cron expression; throws an Error with a plain message for six or seven fields (seconds, years),
 * an `@` alias, an extension SHADE leaves out, an unknown name, a value out of range, or an expression that never runs.
 */
export function parseCron(expr: string): CronSchedule {
  if (typeof expr !== 'string' || !expr.trim()) throw new Error(`A cron expression is ${FIVE_FIELDS}`)
  const fields = expr.trim().split(/\s+/)
  if (fields[0]!.startsWith('@')) throw new Error(`"${fields[0]}": aliases such as @daily are not supported; write the ${FIVE_FIELDS}`)
  if (fields.length === 6 || fields.length === 7) {
    throw new Error(`"${expr.trim()}" has ${fields.length} fields: SHADE's cron has no seconds${fields.length === 7 ? ' or years' : ''}; write the ${FIVE_FIELDS}`)
  }
  if (fields.length !== 5) throw new Error(`"${expr.trim()}" has ${fields.length} field${fields.length === 1 ? '' : 's'}; a cron expression has ${FIVE_FIELDS}`)
  for (const [index, field] of FIELDS.entries()) {
    const problem = fieldProblem(field, fields[index]!)
    if (problem) throw new Error(problem)
  }
  const expression = fields.join(' ')
  // What croner refuses beyond these checks, and an expression that never matches (the 31st of February).
  let next: Date | null
  try {
    next = zoned(expression, 'UTC').nextRun(new Date(Date.UTC(2000, 0, 1)))
  } catch (error) {
    throw new Error(`"${expression}" is not a cron expression SHADE can read: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  if (!next) throw new Error(`"${expression}" never runs: no date matches its day of month and month`)
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields as [string, string, string, string, string]
  return { expression, minute, hour, dayOfMonth, month, dayOfWeek }
}

/** The numbers a checked field (`parseCron`) takes: every value of its list, its ranges and steps. */
function fieldValues(field: typeof FIELDS[number], text: string): number[] {
  const values = new Set<number>()
  for (const item of text.toLowerCase().split(',')) {
    const [, star, from, to, step] = ITEM.exec(item)!
    const low = star ? field.min : valueOf(field, from!) as number
    const high = star ? field.max : to === undefined ? (step === undefined ? low : field.max) : valueOf(field, to) as number
    for (let value = low; value <= high; value += Number(step ?? 1)) values.add(value)
  }
  return [...values].sort((a, b) => a - b)
}

/**
 * The shortest time between two runs a cron schedule may have, in minutes, on a day without a change of the clocks:
 * the gaps between its times of day (its minutes in each of its hours), the one across midnight included. Its days
 * only make gaps longer, so they are left out: the answer is never longer than the real shortest gap.
 */
export function shortestCronGapMinutes(cron: CronSchedule): number {
  const minutes = fieldValues(FIELDS[0], cron.minute)
  const times = fieldValues(FIELDS[1], cron.hour).flatMap(hour => minutes.map(minute => hour * 60 + minute))
  let shortest = times[0]! + 24 * 60 - times[times.length - 1]!
  for (let index = 1; index < times.length; index++) shortest = Math.min(shortest, times[index]! - times[index - 1]!)
  return shortest
}

/** What is wrong with a time zone name, or null: an IANA name `Intl` knows (Europe/Amsterdam, UTC). */
export function timeZoneProblem(timeZone: unknown): string | null {
  if (typeof timeZone !== 'string' || !timeZone) return 'a time zone is an IANA name such as Europe/Amsterdam'
  try {
    new Intl.DateTimeFormat('en', { timeZone })
    return null
  } catch {
    return `"${timeZone}" is not a time zone SHADE knows (an IANA name such as Europe/Amsterdam)`
  }
}

/** croner's schedule of an expression in a time zone; kept, as both are fixed for a schedule. */
const crons = new Map<string, Cron>()
function zoned(expression: string, timeZone: string): Cron {
  const key = `${timeZone} ${expression}`
  let cron = crons.get(key)
  if (!cron) {
    // No function: croner only works the times out and starts no timer.
    cron = new Cron(expression, { timezone: timeZone, mode: '5-part', domAndDow: false })
    if (crons.size > 500) crons.clear()
    crons.set(key, cron)
  }
  return cron
}

const formats = new Map<string, Intl.DateTimeFormat>()
/** The wall-clock time at `time` in `timeZone`, written as if it were UTC (milliseconds, to the second). */
function wallClock(time: number, timeZone: string): number {
  let format = formats.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    formats.set(timeZone, format)
  }
  const part: Record<string, number> = {}
  for (const { type, value } of format.formatToParts(new Date(time))) part[type] = Number(value)
  return Date.UTC(part.year!, part.month! - 1, part.day!, part.hour!, part.minute!, part.second!)
}

/** How far `timeZone` is ahead of UTC at `time` (milliseconds). */
const offsetAt = (time: number, timeZone: string): number => wallClock(time, timeZone) - Math.floor(time / 1000) * 1000

const MINUTE = 60_000
const DAY = 86_400_000

/**
 * Whether `time` is the second time its wall-clock time occurs: in the hour (or half hour) the clocks go back, after
 * an earlier moment that read the same.
 */
function secondTimeAround(time: number, timeZone: string): boolean {
  const offset = offsetAt(time, timeZone)
  for (const back of [15, 30, 60, 120, 180]) {
    const jump = offsetAt(time - back * MINUTE, timeZone) - offset
    if (jump > 0 && offsetAt(time - jump, timeZone) === offset + jump) return true
  }
  return false
}

/** The first minute in (`low`, `high`] with another offset than `low`'s: where the clocks change, found by halving. */
function jumpBetween(low: number, high: number, timeZone: string): number {
  const before = offsetAt(low, timeZone)
  let a = Math.floor(low / MINUTE)
  let b = Math.ceil(high / MINUTE)
  while (b - a > 1) {
    const middle = Math.floor((a + b) / 2)
    if (offsetAt(middle * MINUTE, timeZone) === before) a = middle
    else b = middle
  }
  return b * MINUTE
}

/**
 * The first moment in (`from`, `until`] where the clocks jump forward over a wall-clock minute the expression matches:
 * that minute doesn't exist, so it runs at the jump. Undefined when none.
 */
function skippedRun(expression: string, timeZone: string, from: number, until: number): number | undefined {
  // Clocks change at most a few times a year, never twice a day: compare the offsets a day apart.
  for (let start = from; start < until; start += DAY) {
    const end = Math.min(start + DAY, until)
    if (offsetAt(end, timeZone) <= offsetAt(start, timeZone)) continue
    const jump = jumpBetween(start, end, timeZone)
    if (jump <= from || jump > until) continue
    // The wall-clock minutes skipped: from the minute after the one before the jump, to the jump's own.
    const gapStart = wallClock(jump - MINUTE, timeZone) + MINUTE
    const gapEnd = wallClock(jump, timeZone)
    const match = zoned(expression, 'UTC').nextRun(new Date(gapStart - 1))
    if (match && match.getTime() < gapEnd) return jump
  }
  return undefined
}

/**
 * The first time after `after` the schedule is due, in its time zone (IANA). In the autumn clock change a time that
 * occurs twice runs once (the first); in the spring change a time that doesn't exist runs at the first valid minute
 * after it. Throws for a time zone `Intl` doesn't know.
 */
export function nextRun(cron: CronSchedule, timeZone: string, after: Date): Date {
  const problem = timeZoneProblem(timeZone)
  if (problem) throw new Error(problem)
  const schedule = zoned(cron.expression, timeZone)
  let from = after.getTime()
  // At most one minute at a time through an hour or two the clocks repeat, and a few runs skipped besides.
  for (let tries = 0; tries < 400; tries++) {
    const next = schedule.nextRun(new Date(from))?.getTime()
    if (next === undefined) throw new Error(`"${cron.expression}" has no run after ${after.toISOString()}`)
    const skipped = skippedRun(cron.expression, timeZone, from, Math.max(next, from))
    if (skipped !== undefined) return new Date(skipped)
    if (next > from && !secondTimeAround(next, timeZone)) return new Date(next)
    // A second time around: on from it. Started inside the hour the clocks went back, croner answers with the
    // first time around, before `from`: on to the next minute, until croner is past that hour.
    from = next > from ? next : (Math.floor(from / MINUTE) + 1) * MINUTE
  }
  throw new Error(`Could not work out when "${cron.expression}" runs next in ${timeZone}`)
}
