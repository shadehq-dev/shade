import { and, asc, count, eq, gt, gte, lt, ne } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { tables, type DbOrTx } from '../../../platform/db'
import { conflict, notFound, parseInput, validation } from '../../../platform/errors'
import { normalizeUuid, toIso } from '../../../platform/service-helpers'
import { recordAudit } from '../../audit/server/audit'
import { readSiteSettings } from '../../settings/server/settings'
import { CalendarSettings, SlotQuery, StoredCalendarSettings, type Calendar, type CalendarBooking, type Slot } from '../shared/scheduling'
import { addDays, localParts, minutesOf, timeOf, weekdayOf, zonedInstant } from './time'

/*
 * The scheduling service (decision 0012). Plugins own calendars (`ensureCalendar`), show free slots
 * (`availableSlots`) and reserve them (`reserveSlot`); what a booking is about stays in the plugin. No
 * permission checks here: plugins call these after their own (visitors book through the plugin's routes).
 * - Times are in the site's time zone (site setting `timeZone`).
 * - A plugin that keeps its own record of a booking calls `reserveSlot` and `cancelBooking` with a context whose `db`
 *   is its transaction, so the slot and the record are written together or not at all.
 * - `getCalendar` and `listCalendarBookings` are for plugins: the appointments plugin keeps its own list.
 */

type CalendarRow = typeof tables.calendars.$inferSelect
type BookingRow = typeof tables.calendarBookings.$inferSelect

/** The site's time zone, which every calendar's hours are in. */
const zoneOf = async (db: DbOrTx): Promise<string> => (await readSiteSettings(db)).timeZone

const toCalendar = (row: CalendarRow, timeZone: string): Calendar => ({
  id: row.id,
  source: row.source,
  key: row.key,
  name: row.name,
  settings: StoredCalendarSettings.parse(row.settings),
  timeZone,
  updatedAt: toIso(row.updatedAt)
})

const toBooking = (row: BookingRow): CalendarBooking => ({
  id: row.id,
  calendarId: row.calendarId,
  start: toIso(row.startsAt),
  end: toIso(row.endsAt),
  source: row.source,
  reference: row.reference,
  status: row.status as CalendarBooking['status'],
  createdAt: toIso(row.createdAt)
})

/** A plugin's calendar by its key, created closed (no opening hours) the first time. */
export async function ensureCalendar(ctx: ServiceContext, source: string, key: string, name: string): Promise<Calendar> {
  const [existing] = await ctx.db.select().from(tables.calendars).where(and(eq(tables.calendars.source, source), eq(tables.calendars.key, key)))
  if (existing) return toCalendar(existing, await zoneOf(ctx.db))
  const [created] = await ctx.db.insert(tables.calendars).values({ source, key, name, settings: CalendarSettings.parse({}) })
    .onConflictDoNothing().returning()
  return created ? toCalendar(created, await zoneOf(ctx.db)) : ensureCalendar(ctx, source, key, name)
}

async function calendarRow(db: DbOrTx, id: string): Promise<CalendarRow> {
  const key = normalizeUuid(id)
  const [row] = key ? await db.select().from(tables.calendars).where(eq(tables.calendars.id, key)) : []
  if (!row) throw notFound('Calendar not found')
  return row
}

export async function getCalendar(ctx: ServiceContext, id: string): Promise<Calendar> {
  return toCalendar(await calendarRow(ctx.db, id), await zoneOf(ctx.db))
}

/**
 * Changes when a calendar is open. Existing bookings stay. Audited. VALIDATION for impossible settings (overlapping
 * periods on one day among them). Closed days that have passed are dropped, so they don't count toward the 366.
 */
export async function updateCalendar(ctx: ServiceContext, id: string, input: z.input<typeof CalendarSettings>, now = new Date()): Promise<Calendar> {
  const parsed = parseInput(CalendarSettings, input)
  const timeZone = await zoneOf(ctx.db)
  const today = localParts(now, timeZone).date
  const settings = { ...parsed, closed: parsed.closed.filter(day => day.date >= today) }
  const row = await calendarRow(ctx.db, id)
  const [saved] = await ctx.db.transaction(async (tx) => {
    const result = await tx.update(tables.calendars).set({ settings }).where(eq(tables.calendars.id, row.id)).returning()
    await recordAudit(tx, ctx, { action: 'scheduling.hours.update', targetType: 'calendar', targetId: row.id, summary: `Changed the opening hours of "${row.name}"` })
    return result
  })
  return toCalendar(saved!, timeZone)
}

/**
 * Slot starts of a local date (in the site's time zone) by its week and closed days, with their ends, earliest
 * first. Overlapping periods (saved before they were refused) give each time once.
 */
function slotsOn(settings: CalendarSettings, date: string, timeZone: string): { start: Date, end: Date }[] {
  if (settings.closed.some(day => day.date === date)) return []
  const out = new Map<number, { start: Date, end: Date }>()
  for (const period of settings.week[weekdayOf(date)] ?? []) {
    for (let minute = minutesOf(period.from); minute + settings.slotMinutes <= minutesOf(period.to); minute += settings.slotMinutes) {
      const start = zonedInstant(date, timeOf(minute), timeZone)
      out.set(start.getTime(), { start, end: zonedInstant(date, timeOf(minute + settings.slotMinutes), timeZone) })
    }
  }
  return [...out.values()].sort((a, b) => a.start.getTime() - b.start.getTime())
}

const MAX_DAYS = 62

/**
 * Free slots of a calendar between two local dates (at most 62 days), with how many bookings still fit.
 * Leaves out slots that are full, too soon (`noticeMinutes`) or too far ahead (`daysAhead`).
 */
export async function availableSlots(ctx: ServiceContext, calendarId: string, query: z.input<typeof SlotQuery>, now = new Date()): Promise<Slot[]> {
  const { from, to } = parseInput(SlotQuery, query)
  const calendar = toCalendar(await calendarRow(ctx.db, calendarId), await zoneOf(ctx.db))
  const { settings, timeZone } = calendar
  const today = localParts(now, timeZone).date
  const last = [to, addDays(from, MAX_DAYS - 1), addDays(today, settings.daysAhead)].sort()[0]!
  const earliest = now.getTime() + settings.noticeMinutes * 60_000

  const candidates: { start: Date, end: Date }[] = []
  for (let date = from; date <= last; date = addDays(date, 1)) candidates.push(...slotsOn(settings, date, timeZone))
  const open = candidates.filter(slot => slot.start.getTime() >= earliest)
  if (!open.length) return []

  // A booking keeps its buffer free on both sides: it blocks the slots that start or end within it.
  const buffer = settings.bufferMinutes * 60_000
  const taken = await ctx.db.select().from(tables.calendarBookings).where(and(
    eq(tables.calendarBookings.calendarId, calendar.id),
    ne(tables.calendarBookings.status, 'canceled'),
    lt(tables.calendarBookings.startsAt, new Date(open[open.length - 1]!.end.getTime() + buffer)),
    gt(tables.calendarBookings.endsAt, new Date(open[0]!.start.getTime() - buffer))
  ))
  return open.flatMap((slot) => {
    const overlapping = taken.filter(booking => booking.startsAt.getTime() < slot.end.getTime() + buffer && booking.endsAt.getTime() > slot.start.getTime() - buffer).length
    const left = settings.capacity - overlapping
    return left > 0 ? [{ start: slot.start.toISOString(), end: slot.end.toISOString(), left }] : []
  })
}

/**
 * Reserves one place in the slot starting at `start`, for a plugin's record. The calendar row is locked, so two
 * visitors can never take the last place both. CONFLICT when the slot is full, closed, too soon or too far ahead;
 * VALIDATION when `source` is not the plugin the calendar belongs to. Runs in `ctx.db`'s transaction when it is one.
 */
export async function reserveSlot(
  ctx: ServiceContext,
  input: { calendarId: string, start: string, source: string, reference: string },
  now = new Date()
): Promise<CalendarBooking> {
  const start = new Date(input.start)
  if (Number.isNaN(start.getTime())) throw validation('Invalid input', [{ path: 'start', message: 'Not a time' }])
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(tables.calendars).where(eq(tables.calendars.id, (await calendarRow(tx, input.calendarId)).id)).for('update')
    if (row!.source !== input.source) throw validation('Invalid input', [{ path: 'source', message: 'This calendar belongs to another plugin' }])
    const settings = StoredCalendarSettings.parse(row!.settings)
    const timeZone = await zoneOf(tx)
    const date = localParts(start, timeZone).date
    const slot = slotsOn(settings, date, timeZone).find(candidate => candidate.start.getTime() === start.getTime())
    const today = localParts(now, timeZone).date
    if (!slot || start.getTime() < now.getTime() + settings.noticeMinutes * 60_000 || date > addDays(today, settings.daysAhead)) {
      throw conflict('This time cannot be booked')
    }
    const buffer = settings.bufferMinutes * 60_000
    const [taken] = await tx.select({ value: count() }).from(tables.calendarBookings).where(and(
      eq(tables.calendarBookings.calendarId, row!.id),
      ne(tables.calendarBookings.status, 'canceled'),
      lt(tables.calendarBookings.startsAt, new Date(slot.end.getTime() + buffer)),
      gt(tables.calendarBookings.endsAt, new Date(slot.start.getTime() - buffer))
    ))
    if ((taken?.value ?? 0) >= settings.capacity) throw conflict('This time is fully booked')
    const [booking] = await tx.insert(tables.calendarBookings)
      .values({ calendarId: row!.id, startsAt: slot.start, endsAt: slot.end, source: input.source, reference: input.reference })
      .returning()
    return toBooking(booking!)
  })
}

/**
 * Frees a booking's place. NOT_FOUND for an unknown booking, or one of another plugin (`source`); canceling twice is
 * fine. Runs in `ctx.db`'s transaction when it is one.
 */
export async function cancelBooking(ctx: ServiceContext, id: string, source: string): Promise<CalendarBooking> {
  const key = normalizeUuid(id)
  const [row] = key
    ? await ctx.db.update(tables.calendarBookings).set({ status: 'canceled' }).where(and(eq(tables.calendarBookings.id, key), eq(tables.calendarBookings.source, source))).returning()
    : []
  if (!row) throw notFound('Booking not found')
  return toBooking(row)
}

/** A calendar's bookings from an instant on (default: now), earliest first, at most 500. */
export async function listCalendarBookings(ctx: ServiceContext, calendarId: string, options: { from?: Date, includeCanceled?: boolean } = {}): Promise<CalendarBooking[]> {
  const calendar = await calendarRow(ctx.db, calendarId)
  const rows = await ctx.db.select().from(tables.calendarBookings).where(and(
    eq(tables.calendarBookings.calendarId, calendar.id),
    gte(tables.calendarBookings.startsAt, options.from ?? new Date()),
    options.includeCanceled ? undefined : ne(tables.calendarBookings.status, 'canceled')
  )).orderBy(asc(tables.calendarBookings.startsAt)).limit(500)
  return rows.map(toBooking)
}
