import { describe, expect, it } from 'vitest'
import { nextRun, parseCron, shortestCronGapMinutes, timeZoneProblem } from '../../../kernel/schedules/cron.ts'

/*
 * Cron schedules (decision 0013 point 13; module platform design §4.8, §8): five fields, the next run through croner
 * 10.0.1 in the schedule's time zone, and the nights the clocks change in Europe/Amsterdam. In 2026 the clocks there
 * jump from 02:00 to 03:00 on 29 March (CET, UTC+1, to CEST, UTC+2) and go back from 03:00 to 02:00 on 25 October.
 */

const AMSTERDAM = 'Europe/Amsterdam'

/** The runs after `from`, one after the other, as UTC times. */
function runs(expression: string, from: string, count: number, timeZone = AMSTERDAM): string[] {
  const cron = parseCron(expression)
  const out: string[] = []
  let after = new Date(from)
  for (let index = 0; index < count; index++) {
    after = nextRun(cron, timeZone, after)
    out.push(after.toISOString().slice(0, 16))
  }
  return out
}

describe('parseCron and nextRun', () => {
  it('finds the next run in Europe/Amsterdam across both clock changes, once each', () => {
    // Spring: 02:30 doesn't exist on 29 March. It runs at the first valid minute after it, 03:00 CEST (01:00 UTC),
    // once, and at 02:30 again from the next day.
    expect(runs('30 2 * * *', '2026-03-28T12:00:00Z', 3)).toEqual(['2026-03-29T01:00', '2026-03-30T00:30', '2026-03-31T00:30'])
    // A time the clocks skip runs at the jump even when the next one it matches is later the same night.
    expect(runs('10,40 * * * *', '2026-03-29T00:30:00Z', 4)).toEqual(['2026-03-29T00:40', '2026-03-29T01:00', '2026-03-29T01:10', '2026-03-29T01:40'])
    // Every quarter hour: 02:00 to 02:45 don't exist; they and 03:00 are one run at 03:00.
    expect(runs('*/15 * * * *', '2026-03-29T00:40:00Z', 4)).toEqual(['2026-03-29T00:45', '2026-03-29T01:00', '2026-03-29T01:15', '2026-03-29T01:30'])
    // An hour the jump doesn't touch keeps its time.
    expect(runs('0 4 * * *', '2026-03-28T12:00:00Z', 2)).toEqual(['2026-03-29T02:00', '2026-03-30T02:00'])

    // Autumn: 02:30 happens twice on 25 October (CEST, then CET). It runs once, the first time (00:30 UTC).
    expect(runs('30 2 * * *', '2026-10-24T12:00:00Z', 3)).toEqual(['2026-10-25T00:30', '2026-10-26T01:30', '2026-10-27T01:30'])
    // Not the second time either when the search starts between the two.
    expect(runs('30 2 * * *', '2026-10-25T00:45:00Z', 1)).toEqual(['2026-10-26T01:30'])
    expect(runs('45 2 * * *', '2026-10-25T01:10:00Z', 1)).toEqual(['2026-10-26T01:45'])
    // Every quarter hour: 02:00 to 02:45 run in the first hour only, then 03:00 CET.
    expect(runs('*/15 * * * *', '2026-10-24T23:50:00Z', 6)).toEqual(['2026-10-25T00:00', '2026-10-25T00:15', '2026-10-25T00:30', '2026-10-25T00:45', '2026-10-25T02:00', '2026-10-25T02:15'])
    expect(runs('*/15 * * * *', '2026-10-25T01:05:00Z', 1)).toEqual(['2026-10-25T02:00'])

    // In the schedule's own time zone: 03:00 in London is an hour after 03:00 in Amsterdam; UTC never jumps.
    expect(runs('0 3 * * *', '2026-07-01T00:00:00Z', 1, 'Europe/London')).toEqual(['2026-07-01T02:00'])
    expect(runs('30 2 * * *', '2026-03-28T12:00:00Z', 2, 'UTC')).toEqual(['2026-03-29T02:30', '2026-03-30T02:30'])
    // Names of months and days; 7 is Sunday as well as 0; day of month or day of week, as in every cron.
    expect(runs('0 9 * * MON', '2026-10-22T00:00:00Z', 1)).toEqual(['2026-10-26T08:00'])
    expect(runs('0 9 * * 7', '2026-10-22T00:00:00Z', 1)).toEqual(['2026-10-25T08:00'])
    expect(runs('0 0 1 jan *', '2026-10-22T00:00:00Z', 1)).toEqual(['2026-12-31T23:00'])
    expect(runs('0 12 13 * fri', '2026-11-01T00:00:00Z', 2)).toEqual(['2026-11-06T11:00', '2026-11-13T11:00'])
    // Strictly after: a run's own time gives the next one.
    expect(nextRun(parseCron('0 3 * * *'), AMSTERDAM, new Date('2026-07-01T01:00:00Z')).toISOString()).toBe('2026-07-02T01:00:00.000Z')
  })

  it('refuses six fields, seconds and unknown names', () => {
    expect(() => parseCron('0 0 3 * * *')).toThrow('has 6 fields: SHADE\'s cron has no seconds')
    expect(() => parseCron('0 0 3 * * * 2027')).toThrow('has 7 fields: SHADE\'s cron has no seconds or years')
    expect(() => parseCron('0 3 * *')).toThrow('has 4 fields; a cron expression has five fields')
    expect(() => parseCron('')).toThrow('A cron expression is five fields')
    expect(() => parseCron('@daily')).toThrow('aliases such as @daily are not supported')
    expect(() => parseCron('0 3 * * funday')).toThrow('unknown name "funday" in the day of week field')
    expect(() => parseCron('0 3 * mon *')).toThrow('unknown name "mon" in the month field')
    expect(() => parseCron('0 noon * * *')).toThrow('"noon" is not a number in the hour field')
    // The extensions of other cron dialects.
    for (const expression of ['0 0 L * *', '0 0 15W * *', '0 0 ? * *', '0 0 * * 5#2', '0 0 * * 5L']) {
      expect(() => parseCron(expression), expression).toThrow('L, W, # and ? are not supported')
    }
    // Values out of range, backwards ranges, steps without * or a range, and a date that never comes.
    expect(() => parseCron('60 * * * *')).toThrow('60 is outside the minute field (0 to 59)')
    expect(() => parseCron('0 24 * * *')).toThrow('24 is outside the hour field (0 to 23)')
    expect(() => parseCron('0 0 0 * *')).toThrow('0 is outside the day of month field (1 to 31)')
    expect(() => parseCron('0 0 * * 8')).toThrow('8 is outside the day of week field (0 to 7)')
    expect(() => parseCron('0 17-9 * * *')).toThrow('runs backwards')
    expect(() => parseCron('5/10 * * * *')).toThrow('a step goes after * or a range')
    expect(() => parseCron('*/0 * * * *')).toThrow('a step is at least 1')
    expect(() => parseCron('0 0 31 2 *')).toThrow('never runs')
    // What is accepted: *, lists, ranges, steps and names, normalised to single spaces.
    expect(parseCron('  */5  8-18/2 1,15 jan-jun   mon-fri ')).toEqual({
      expression: '*/5 8-18/2 1,15 jan-jun mon-fri', minute: '*/5', hour: '8-18/2', dayOfMonth: '1,15', month: 'jan-jun', dayOfWeek: 'mon-fri'
    })
    // Time zones are IANA names.
    expect(timeZoneProblem('Europe/Amsterdam')).toBeNull()
    expect(timeZoneProblem('UTC')).toBeNull()
    expect(timeZoneProblem('Mars/Olympus')).toContain('is not a time zone SHADE knows')
    expect(() => nextRun(parseCron('0 3 * * *'), 'Mars/Olympus', new Date())).toThrow('is not a time zone SHADE knows')
  })
})

describe('shortestCronGapMinutes', () => {
  it('finds the shortest time between two runs, across hours and midnight', () => {
    const gap = (expression: string) => shortestCronGapMinutes(parseCron(expression))
    expect(gap('0 3 * * *')).toBe(24 * 60)
    expect(gap('*/15 * * * *')).toBe(15)
    expect(gap('*/10 * * * *')).toBe(10)
    expect(gap('* * * * *')).toBe(1)
    // 0 and 50 every hour: 50 minutes, then 10 to the next hour.
    expect(gap('0,50 * * * *')).toBe(10)
    // Across midnight: 23:55, then 00:05.
    expect(gap('5,55 0,23 * * *')).toBe(10)
    expect(gap('30 8-18 * * mon-fri')).toBe(60)
    expect(gap('7-59/20 * * * *')).toBe(20)
    // Its days never make a gap shorter: they are left out.
    expect(gap('0 12 1 * *')).toBe(24 * 60)
  })
})
