import { describe, expect, it } from 'vitest'
import { addDays, localParts, weekdayOf, zonedInstant } from '../../kernel/time.ts'

const AMS = 'Europe/Amsterdam'

describe('local times', () => {
  it('turns local Amsterdam times into instants, summer and winter', () => {
    expect(zonedInstant('2026-07-01', '09:00', AMS).toISOString()).toBe('2026-07-01T07:00:00.000Z')
    expect(zonedInstant('2026-12-01', '09:00', AMS).toISOString()).toBe('2026-12-01T08:00:00.000Z')
    expect(localParts(new Date('2026-07-01T07:00:00Z'), AMS)).toEqual({ date: '2026-07-01', time: '09:00' })
  })

  it('handles the clock changes: a missing time moves on, a doubled one takes the first', () => {
    // 29 March 2026, 02:00 → 03:00: 02:30 does not exist.
    expect(zonedInstant('2026-03-29', '02:30', AMS).toISOString()).toBe('2026-03-29T01:30:00.000Z')
    expect(zonedInstant('2026-03-29', '09:00', AMS).toISOString()).toBe('2026-03-29T07:00:00.000Z')
    // 25 October 2026, 03:00 → 02:00: 02:30 happens twice.
    expect(zonedInstant('2026-10-25', '02:30', AMS).toISOString()).toBe('2026-10-25T00:30:00.000Z')
    expect(zonedInstant('2026-10-25', '09:00', AMS).toISOString()).toBe('2026-10-25T08:00:00.000Z')
  })

  it('knows weekdays and adds days across months', () => {
    expect(weekdayOf('2026-10-12')).toBe(0) // Monday
    expect(weekdayOf('2026-10-18')).toBe(6) // Sunday
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01')
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30')
  })
})
