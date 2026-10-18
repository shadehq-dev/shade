/*
 * Dates as expressions hold them: ISO 8601 text, a day (`2026-10-18`) or a moment (`2026-10-18T09:30:00Z`, with or
 * without seconds, fractions and an offset; without an offset it is UTC). Read strictly: a month 13, a 30 February or
 * a 99:99 is not a date, never rolled over into another one the way `Date.parse` does.
 */

/** A day: `2026-10-18`. */
export const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
/** A moment: `2026-10-18T09:30`, `…:00`, `…:00.123`, with `Z` or `+02:00`, or no offset (UTC). */
export const ISO_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:Z|([+-])(\d{2}):(\d{2}))?$/

const daysIn = (year: number, month: number) => [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!

/** Milliseconds since 1970 at midnight UTC of a valid day, or null. */
function utc(year: number, month: number, day: number): number | null {
  if (month < 1 || month > 12 || day < 1 || day > daysIn(year, month)) return null
  const date = new Date(0)
  // setUTCFullYear, not Date.UTC: Date.UTC reads the years 0 to 99 as 1900 to 1999.
  date.setUTCFullYear(year, month - 1, day)
  return date.getTime()
}

/** The day `text` names, as the milliseconds of its midnight UTC, or null when it is not a valid ISO day. */
export function readDay(text: string): number | null {
  const match = ISO_DATE.exec(text)
  return match ? utc(Number(match[1]), Number(match[2]), Number(match[3])) : null
}

/** The moment `text` names, in milliseconds since 1970, or null when it is not a valid ISO date and time. */
export function readMoment(text: string): number | null {
  const match = ISO_DATE_TIME.exec(text)
  if (!match) return null
  const [, year, month, day, hour, minute, second = '0', fraction = '', sign, offsetHours = '0', offsetMinutes = '0'] = match
  const midnight = utc(Number(year), Number(month), Number(day))
  if (midnight === null || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 || Number(offsetHours) > 23 || Number(offsetMinutes) > 59) return null
  const offset = sign ? (sign === '+' ? 1 : -1) * (Number(offsetHours) * 60 + Number(offsetMinutes)) : 0
  const time = ((Number(hour) * 60 + Number(minute) - offset) * 60 + Number(second)) * 1000 + Number(fraction.padEnd(3, '0').slice(0, 3))
  return midnight + time
}
