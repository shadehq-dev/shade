import { describe, expect, it } from 'vitest'
import { appliesOn, closedRules, isOpen, openIntervals, periodsOn, TimeException, TimeRules, withoutPast } from '../../../../modules/business/time-rules/shared/time-rules.ts'

const zone = 'Europe/Amsterdam'
const nineToFive = [{ from: '09:00', to: '17:00' }]
/** Open Monday to Friday, 9 to 5. */
const weekdays = (exceptions: unknown[] = []): TimeRules => TimeRules.parse({ week: [nineToFive, nineToFive, nineToFive, nineToFive, nineToFive, [], []], exceptions })

describe('time rules (decision 0002 point 21.4)', () => {
  it('opens the week\'s periods, and nothing on closed rules', () => {
    // 16 November 2026 is a Monday, 21 November a Saturday.
    expect(periodsOn(weekdays(), '2026-11-16')).toEqual(nineToFive)
    expect(periodsOn(weekdays(), '2026-11-21')).toEqual([])
    expect(periodsOn(closedRules(), '2026-11-16')).toEqual([])
  })

  it('recurs every week, every month on a day or on the nth weekday, and every year, until its end', () => {
    const on = (exception: Record<string, unknown>, date: string) => appliesOn(TimeException.parse({ kind: 'closed', ...exception }), date)
    expect(on({ date: '2026-11-16', every: 'week' }, '2026-11-23')).toBe(true)
    expect(on({ date: '2026-11-16', every: 'week' }, '2026-11-24')).toBe(false)
    expect(on({ date: '2026-11-16', every: 'week' }, '2026-11-09')).toBe(false) // before it starts
    expect(on({ date: '2026-01-31', every: 'month' }, '2026-03-31')).toBe(true)
    expect(on({ date: '2026-01-31', every: 'month' }, '2026-02-28')).toBe(false) // no 31 February: skipped
    // The first Monday of the month: 2 November, 7 December 2026.
    expect(on({ date: '2026-11-02', every: 'month-weekday' }, '2026-12-07')).toBe(true)
    expect(on({ date: '2026-11-02', every: 'month-weekday' }, '2026-12-14')).toBe(false)
    expect(on({ date: '2026-12-25', every: 'year' }, '2030-12-25')).toBe(true)
    expect(on({ date: '2026-12-25', every: 'year', until: '2028-12-31' }, '2030-12-25')).toBe(false)
    expect(on({ date: '2026-12-24', until: '2026-12-31' }, '2026-12-28')).toBe(true) // a range of days
    expect(on({ date: '2026-12-24' }, '2026-12-25')).toBe(false)
  })

  it('lets a dated exception decide over a recurring one, and a closing over an opening', () => {
    const rules = weekdays([
      { kind: 'closed', date: '2026-11-02', every: 'month-weekday', note: 'Staff day' },
      { kind: 'open', date: '2026-12-07', periods: [{ from: '10:00', to: '12:00' }], note: 'Open after all' },
      { kind: 'open', date: '2026-11-22', every: 'week', until: '2026-12-31', periods: [{ from: '12:00', to: '17:00' }], note: 'Sundays in December' },
      { kind: 'closed', date: '2026-12-27' }
    ])
    expect(periodsOn(rules, '2026-11-02')).toEqual([]) // first Monday, closed
    expect(periodsOn(rules, '2026-12-07')).toEqual([{ from: '10:00', to: '12:00' }]) // dated opening beats the recurring closing
    expect(periodsOn(rules, '2026-12-20')).toEqual([{ from: '12:00', to: '17:00' }]) // a Sunday in December
    expect(periodsOn(rules, '2026-12-27')).toEqual([]) // dated closing beats the Sunday opening
    expect(periodsOn(rules, '2027-01-03')).toEqual([]) // after its end
  })

  it('turns periods into moments right across the clock change', () => {
    // 25 October 2026: summer time ends in Amsterdam (UTC+2 before, UTC+1 after).
    const rules = TimeRules.parse({ week: Array.from({ length: 7 }, () => nineToFive) })
    const intervals = openIntervals(rules, new Date('2026-10-24T00:00:00Z'), new Date('2026-10-26T00:00:00Z'), zone)
    expect(intervals.map(interval => [interval.start.toISOString(), interval.end.toISOString()])).toEqual([
      ['2026-10-24T07:00:00.000Z', '2026-10-24T15:00:00.000Z'],
      ['2026-10-25T08:00:00.000Z', '2026-10-25T16:00:00.000Z']
    ])
  })

  it('cuts intervals to the moments asked, and joins periods that touch across midnight', () => {
    const late = TimeRules.parse({ week: Array.from({ length: 7 }, () => [{ from: '00:00', to: '02:00' }, { from: '20:00', to: '23:59' }]) })
    const intervals = openIntervals(late, new Date('2026-11-16T20:00:00Z'), new Date('2026-11-17T00:30:00Z'), zone)
    expect(intervals.map(interval => [interval.start.toISOString(), interval.end.toISOString()])).toEqual([['2026-11-16T20:00:00.000Z', '2026-11-16T22:59:00.000Z'], ['2026-11-16T23:00:00.000Z', '2026-11-17T00:30:00.000Z']])
    expect(isOpen(weekdays(), new Date('2026-11-16T08:00:00Z'), zone)).toBe(true) // Monday 9:00 in Amsterdam
    expect(isOpen(weekdays(), new Date('2026-11-16T16:00:00Z'), zone)).toBe(false) // 17:00: closed, the end is not included
    expect(() => openIntervals(weekdays(), new Date('2026-01-01T00:00:00Z'), new Date('2028-01-01T00:00:00Z'), zone)).toThrow(/at most/)
  })

  it('refuses rules that can\'t hold, and drops exceptions that are over', () => {
    expect(TimeRules.safeParse({ week: [[{ from: '09:00', to: '12:00' }, { from: '11:00', to: '13:00' }], [], [], [], [], [], []] }).success).toBe(false)
    expect(TimeException.safeParse({ kind: 'open', date: '2026-12-24' }).success).toBe(false) // an opening needs hours
    expect(TimeException.safeParse({ kind: 'closed', date: '2026-12-24', periods: nineToFive }).success).toBe(false)
    expect(TimeException.safeParse({ kind: 'closed', date: '2026-12-24', until: '2026-12-01' }).success).toBe(false)
    const rules = weekdays([{ kind: 'closed', date: '2026-01-01' }, { kind: 'closed', date: '2026-01-01', every: 'year' }, { kind: 'closed', date: '2026-01-01', every: 'week', until: '2026-06-30' }, { kind: 'closed', date: '2026-12-31' }])
    expect(withoutPast(rules, '2026-11-18').exceptions.map(exception => [exception.date, exception.every])).toEqual([['2026-01-01', 'year'], ['2026-12-31', 'once']])
  })
})
