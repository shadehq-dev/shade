import { describe, expect, it } from 'vitest'
import { formatCalendarDay, formatMoment, relativeTo } from '../../../app/utils/dates.ts'

// One moment: 10 November 2026, 23:30 in UTC, which is already the 11th in Amsterdam.
const moment = '2026-11-10T23:30:00.000Z'

describe('the admin’s dates (UI review 5c)', () => {
  it('shows a moment in the site’s time zone, not the browser’s, in the admin’s language', () => {
    expect(formatMoment(moment, 'nl', 'Europe/Amsterdam')).toBe('11 nov 2026, 00:30')
    expect(formatMoment(moment, 'en', 'Europe/Amsterdam')).toBe('11 Nov 2026, 00:30')
    expect(formatMoment(moment, 'en', 'America/New_York')).toBe('10 Nov 2026, 18:30')
    expect(formatMoment(moment, 'nl', 'Europe/Amsterdam', 'date')).toBe('11 nov 2026')
  })

  it('shows a calendar date as the same day in every time zone', () => {
    expect(formatCalendarDay('2026-11-10', 'nl')).toBe('10 nov 2026')
    expect(formatCalendarDay('2026-11-10', 'en')).toBe('10 Nov 2026')
  })

  it('says how long ago in the admin’s language, and nothing under a minute', () => {
    const now = Date.parse(moment)
    expect(relativeTo(new Date(now - 3 * 3600_000), now, 'en')).toBe('3 hours ago')
    expect(relativeTo(new Date(now - 24 * 3600_000), now, 'nl')).toBe('gisteren')
    expect(relativeTo(new Date(now + 2 * 24 * 3600_000), now, 'en')).toBe('in 2 days')
    expect(relativeTo(new Date(now - 20_000), now, 'en')).toBeNull()
  })
})
