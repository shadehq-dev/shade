/*
 * Local dates and times in a time zone (the kernel's: scheduling, publishing, analytics and retention use them), with the platform's Intl only (no date library). Opening hours are
 * local ("09:00 in Amsterdam"); bookings are stored as instants. Daylight saving changes are handled: a local
 * time that does not exist (02:30 on the spring change) moves forward, one that exists twice takes the first.
 */

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone)
  if (!found) {
    found = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    formatters.set(timeZone, found)
  }
  return found
}

/** The local wall-clock parts of an instant in a time zone. */
export function localParts(instant: Date, timeZone: string): { date: string, time: string } {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(instant).map(part => [part.type, part.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

/** Offset of a time zone at an instant, in milliseconds (Amsterdam in summer: +2h). */
function offsetAt(instant: Date, timeZone: string): number {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(instant).map(part => [part.type, part.value]))
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second))
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000
}

/** The instant of a local date and time (`2026-10-25`, `09:00`) in a time zone. */
export function zonedInstant(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number]
  const [hour, minute] = time.split(':').map(Number) as [number, number]
  const wall = Date.UTC(year, month - 1, day, hour, minute)
  const HALF_DAY = 12 * 3600_000
  // The offsets before and after any change that day; a candidate is right when it reads back as the wall time.
  const candidates = [...new Set([wall - offsetAt(new Date(wall - HALF_DAY), timeZone), wall - offsetAt(new Date(wall + HALF_DAY), timeZone)])]
  const valid = candidates.filter((candidate) => {
    const local = localParts(new Date(candidate), timeZone)
    return local.date === date && local.time === time
  })
  // Twice (autumn): the first. Never (spring gap): with the offset before the change, which lands after the gap.
  return new Date(valid.length ? Math.min(...valid) : wall - offsetAt(new Date(wall - HALF_DAY), timeZone))
}

/** Monday = 0 … Sunday = 6, for a local date. */
export function weekdayOf(date: string): number {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number]
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7
}

/** The local date `days` after `date`. */
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

/** Minutes since midnight of `HH:MM`. */
export const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/** `HH:MM` of minutes since midnight. */
export const timeOf = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
