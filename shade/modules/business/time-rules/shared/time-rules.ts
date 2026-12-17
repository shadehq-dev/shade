import * as z from 'zod'
import { addDays, localParts, weekdayOf, zonedInstant } from '../../../../kernel/time.ts'

/*
 * Time rules (decision 0002 point 21.4): when something is open, as rules in the site's time zone. A week of opening
 * periods, and exceptions that close a day or open it at other times, once or recurring (every week, every month on a
 * day, every month on the nth weekday, every year). Browser-safe: the admin's opening-hours field and modules' screens
 * use the same rules the server does. Moments come out right across clock changes: each period is a local time on a
 * local date, turned into an instant in the time zone (`zonedInstant`).
 */

const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'A time like 09:30')
const LocalDate = z.iso.date()

/** One opening period on a day: `09:00`–`12:30`. */
export const OpeningPeriod = z.object({ from: Time, to: Time }).refine(period => period.from < period.to, { message: 'Ends before it starts', params: { key: 'timeRules.errors.endsBeforeStart' }, path: ['to'] })
export type OpeningPeriod = z.infer<typeof OpeningPeriod>

/** Periods of one day that overlap (sorted by start): they would open the same time twice. */
const overlaps = (periods: readonly OpeningPeriod[]): boolean => [...periods].sort((a, b) => a.from.localeCompare(b.from)).some((period, index, sorted) => index > 0 && period.from < sorted[index - 1]!.to)
const Periods = z.array(OpeningPeriod).max(4).refine(periods => !overlaps(periods), { message: 'Periods on one day may not overlap', params: { key: 'timeRules.errors.periodsOverlap' } })

/**
 * How an exception recurs, from its first `date`:
 * - `once`: that date, or every date from it through `until`;
 * - `week`: every week on that date's weekday;
 * - `month`: every month on that date's day (a month without the day is skipped);
 * - `month-weekday`: every month on the same weekday in the same week of the month (the first Monday, the third
 *   Friday; the fifth only in months that have one);
 * - `year`: every year on that day and month (29 February only in leap years).
 * A recurring exception stops after `until` when given.
 */
export const RECURRENCES = ['once', 'week', 'month', 'month-weekday', 'year'] as const
export type Recurrence = typeof RECURRENCES[number]

/** A day closed although the week says open, or open at other times than the week says. */
export const TimeException = z.object({
  kind: z.enum(['closed', 'open']),
  /** The first date it applies to, in the site's time zone. */
  date: LocalDate,
  every: z.enum(RECURRENCES).default('once'),
  /** The last date it applies to; none: one day (`once`) or for ever (recurring). */
  until: LocalDate.optional(),
  /** For `open`: the periods it is open, instead of the week's. Empty for `closed`, which closes the whole day. */
  periods: Periods.default([]),
  note: z.string().trim().max(100).default('')
}).refine(exception => !exception.until || exception.until >= exception.date, { message: 'Ends before it starts', params: { key: 'timeRules.errors.endsBeforeStart' }, path: ['until'] })
  .refine(exception => exception.kind === 'open' ? exception.periods.length > 0 : exception.periods.length === 0, { message: 'An opening needs its hours; a closed day has none', params: { key: 'timeRules.errors.periods' }, path: ['periods'] })
export type TimeException = z.infer<typeof TimeException>

const EMPTY_WEEK: OpeningPeriod[][] = [[], [], [], [], [], [], []]

/** When something is open: opening periods per weekday (Monday first) and the exceptions. Saved: no overlaps. */
export const TimeRules = z.object({
  week: z.array(Periods).length(7).default(EMPTY_WEEK),
  exceptions: z.array(TimeException).max(366).default([])
})
export type TimeRules = z.infer<typeof TimeRules>
export type TimeRulesInput = z.input<typeof TimeRules>

/** Closed every day: rules no one has filled in yet. */
export const closedRules = (): TimeRules => ({ week: EMPTY_WEEK.map(() => []), exceptions: [] })

const dayOf = (date: string): number => Number(date.slice(8, 10))
const weekOfMonth = (date: string): number => Math.ceil(dayOf(date) / 7)

/** Whether `exception` applies on the local date `date`. */
export function appliesOn(exception: TimeException, date: string): boolean {
  if (date < exception.date || (exception.until && date > exception.until)) return false
  switch (exception.every) {
    case 'once': return exception.until ? true : date === exception.date
    case 'week': return weekdayOf(date) === weekdayOf(exception.date)
    case 'month': return dayOf(date) === dayOf(exception.date)
    case 'month-weekday': return weekdayOf(date) === weekdayOf(exception.date) && weekOfMonth(date) === weekOfMonth(exception.date)
    case 'year': return date.slice(5) === exception.date.slice(5)
  }
}

/** Periods sorted, with touching or overlapping ones joined. */
function joined(periods: readonly OpeningPeriod[]): OpeningPeriod[] {
  const out: OpeningPeriod[] = []
  for (const period of [...periods].sort((a, b) => a.from.localeCompare(b.from))) {
    const last = out[out.length - 1]
    if (last && period.from <= last.to) last.to = period.to > last.to ? period.to : last.to
    else out.push({ ...period })
  }
  return out
}

/**
 * The opening periods of a local date. Exceptions on that date decide over the week: dated ones (`once`) over
 * recurring ones, and among those, a closing over an opening. Openings on one date join.
 */
export function periodsOn(rules: TimeRules, date: string): OpeningPeriod[] {
  const applying = rules.exceptions.filter(exception => appliesOn(exception, date))
  const dated = applying.filter(exception => exception.every === 'once')
  const deciding = dated.length ? dated : applying
  if (deciding.some(exception => exception.kind === 'closed')) return []
  if (deciding.length) return joined(deciding.flatMap(exception => exception.periods))
  return joined(rules.week[weekdayOf(date)] ?? [])
}

/** One stretch of open time. */
export interface OpenInterval {
  start: Date
  end: Date
}

/** The most days `openIntervals` looks at in one call. */
export const MAX_INTERVAL_DAYS = 400

/**
 * The open time between two moments, in `timeZone`: each local date's periods as instants, cut to `[from, to)`, with
 * ones that touch across midnight joined. At most `MAX_INTERVAL_DAYS` days; a longer span throws.
 */
export function openIntervals(rules: TimeRules, from: Date, to: Date, timeZone: string): OpenInterval[] {
  if (!(from < to)) return []
  const first = addDays(localParts(from, timeZone).date, -1)
  const last = localParts(to, timeZone).date
  const out: OpenInterval[] = []
  let days = 0
  for (let date = first; date <= last; date = addDays(date, 1)) {
    if (++days > MAX_INTERVAL_DAYS + 2) throw new Error(`openIntervals looks at most ${MAX_INTERVAL_DAYS} days at once`)
    for (const period of periodsOn(rules, date)) {
      const start = new Date(Math.max(zonedInstant(date, period.from, timeZone).getTime(), from.getTime()))
      const end = new Date(Math.min(zonedInstant(date, period.to, timeZone).getTime(), to.getTime()))
      if (start >= end) continue
      const previous = out[out.length - 1]
      if (previous && previous.end.getTime() >= start.getTime()) previous.end = end > previous.end ? end : previous.end
      else out.push({ start, end })
    }
  }
  return out
}

/** Whether the rules say open at `at`, in `timeZone`. */
export function isOpen(rules: TimeRules, at: Date, timeZone: string): boolean {
  return openIntervals(rules, at, new Date(at.getTime() + 1), timeZone).length > 0
}

/**
 * The rules without exceptions that are over by `today` (a local date): a dated one whose last date has passed, or a
 * recurring one whose `until` has. Saved rules drop them, so they don't count toward the 366.
 */
export function withoutPast(rules: TimeRules, today: string): TimeRules {
  return { ...rules, exceptions: rules.exceptions.filter(exception => (exception.until ?? (exception.every === 'once' ? exception.date : today)) >= today) }
}
