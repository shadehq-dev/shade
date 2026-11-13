import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import { and, count, eq, getTableName, gt, inArray, lt, ne } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { assertUnchangedSince, conflict, forbidden, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { requirePluginCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { type Calendar, type CalendarBooking, CalendarSettings, EnsureCalendarInput, UpdateCalendarInput, ReserveSlotInput, StoredCalendarSettings, type TimeSlot, TimeSlotQuery } from '../shared/calendars.ts'
import { addDays, localParts, minutesOf, timeOf, weekdayOf, zonedInstant } from '../../../kernel/time.ts'
import { calendarBookings, calendars as calendarsTable } from './calendars.sql.ts'

/*
 * The scheduling service (decision 0010 point 8). Plugins own calendars (`ensureCalendar`), show free slots
 * (`availableSlots`) and reserve them (`reserveSlot`); what a booking is about stays in the plugin. No
 * permission checks here: plugins call these after their own (visitors book through the plugin's routes).
 * - Each function works only with the context SHADE gave a plugin's code and the plugin's `calendars` capability, and
 *   reaches only that plugin's own calendars and bookings: another plugin's are not found.
 * - Times are in the site's time zone (site setting `timeZone`).
 * - A plugin that keeps its own record of a booking calls `reserveSlot` and `cancelBooking` with a context whose `db`
 *   is its transaction, so the slot and the record are written together or not at all.
 */

type CalendarRow = typeof calendarsTable.$inferSelect
type BookingRow = typeof calendarBookings.$inferSelect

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

/** The plugin whose context this is, with the `calendars` capability. FORBIDDEN for any other context. */
async function callingPlugin(ctx: ServiceContext): Promise<string> {
  return (await requirePluginCapability(ctx, 'calendars', () => forbidden({ key: 'calendars.errors.pluginsOwn' }, 'Calendars are a plugin\'s own: use the context SHADE gave the plugin\'s code'))).plugin
}

/** A plugin's calendar by its key, created closed (no opening hours) the first time. */
export async function ensureCalendar(ctx: ServiceContext, key: string, name: string): Promise<Calendar> {
  const source = await callingPlugin(ctx)
  parseInput(EnsureCalendarInput, { key, name })
  const [existing] = await ctx.db.select().from(calendarsTable).where(and(eq(calendarsTable.source, source), eq(calendarsTable.key, key)))
  if (existing) return toCalendar(existing, await zoneOf(ctx.db))
  const [created] = await ctx.db.insert(calendarsTable).values({ source, key, name, settings: CalendarSettings.parse({}) })
    .onConflictDoNothing().returning()
  return created ? toCalendar(created, await zoneOf(ctx.db)) : ensureCalendar(ctx, key, name)
}

/** One of the plugin's own calendars (locked, with `forUpdate`, until `db`'s transaction ends). NOT_FOUND for an unknown one, or another plugin's. */
async function calendarRow(db: DbOrTx, id: string, source: string, forUpdate = false): Promise<CalendarRow> {
  const key = normalizeUuid(id)
  const select = db.select().from(calendarsTable).where(and(eq(calendarsTable.id, key ?? ''), eq(calendarsTable.source, source)))
  const [row] = key ? await (forUpdate ? select.for('update') : select) : []
  if (!row) throw notFound({ key: 'calendars.errors.notFound' }, 'Calendar not found')
  return row
}

/**
 * Changes when a calendar is open. Existing bookings stay. Audited. VALIDATION for impossible settings (overlapping
 * periods on one day among them). Closed days that have passed are dropped, so they don't count toward the 366.
 * The settings are saved whole: with `baseUpdatedAt` (the calendar's `updatedAt` as the plugin's screen read it), a
 * calendar saved since is not overwritten (CONFLICT `common.errors.changedMeanwhile`), so a closed day another admin
 * added meanwhile is never dropped. Left out, the last save wins.
 */
export async function updateCalendar(ctx: ServiceContext, id: string, input: z.input<typeof UpdateCalendarInput>, now = new Date()): Promise<Calendar> {
  const source = await callingPlugin(ctx)
  const { baseUpdatedAt, ...parsed } = parseInput(UpdateCalendarInput, input)
  const timeZone = await zoneOf(ctx.db)
  const today = localParts(now, timeZone).date
  const settings = { ...parsed, closed: parsed.closed.filter(day => day.date >= today) }
  const [saved] = await ctx.db.transaction(async (tx) => {
    const row = await calendarRow(tx, id, source, true)
    assertUnchangedSince(baseUpdatedAt, row.updatedAt)
    const result = await tx.update(calendarsTable).set({ settings }).where(eq(calendarsTable.id, row.id)).returning()
    await recordAudit(tx, ctx, { action: 'calendars.hours.update', targetType: 'calendar', targetId: row.id, summary: `Changed the opening hours of "${row.name}"` })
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
export async function availableSlots(ctx: ServiceContext, calendarId: string, query: z.input<typeof TimeSlotQuery>, now = new Date()): Promise<TimeSlot[]> {
  const source = await callingPlugin(ctx)
  const { from, to } = parseInput(TimeSlotQuery, query)
  const calendar = toCalendar(await calendarRow(ctx.db, calendarId, source), await zoneOf(ctx.db))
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
  const taken = await ctx.db.select().from(calendarBookings).where(and(
    eq(calendarBookings.calendarId, calendar.id),
    ne(calendarBookings.status, 'canceled'),
    lt(calendarBookings.startsAt, new Date(open[open.length - 1]!.end.getTime() + buffer)),
    gt(calendarBookings.endsAt, new Date(open[0]!.start.getTime() - buffer))
  ))
  return open.flatMap((slot) => {
    const overlapping = taken.filter(booking => booking.startsAt.getTime() < slot.end.getTime() + buffer && booking.endsAt.getTime() > slot.start.getTime() - buffer).length
    const left = settings.capacity - overlapping
    return left > 0 ? [{ start: slot.start.toISOString(), end: slot.end.toISOString(), left }] : []
  })
}

/**
 * Reserves one place in the slot starting at `start`, for the plugin's record. The calendar row is locked, so two
 * visitors can never take the last place both. CONFLICT when the slot is full, closed, too soon or too far ahead;
 * NOT_FOUND for another plugin's calendar. Runs in `ctx.db`'s transaction when it is one.
 */
export async function reserveSlot(
  ctx: ServiceContext,
  input: { calendarId: string, start: string, reference: string },
  now = new Date()
): Promise<CalendarBooking> {
  const source = await callingPlugin(ctx)
  parseInput(ReserveSlotInput, input)
  const start = new Date(input.start)
  if (Number.isNaN(start.getTime())) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'start', message: 'Not a time', key: 'calendars.errors.notATime' }])
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(calendarsTable).where(eq(calendarsTable.id, (await calendarRow(tx, input.calendarId, source)).id)).for('update')
    const settings = StoredCalendarSettings.parse(row!.settings)
    const timeZone = await zoneOf(tx)
    const date = localParts(start, timeZone).date
    const slot = slotsOn(settings, date, timeZone).find(candidate => candidate.start.getTime() === start.getTime())
    const today = localParts(now, timeZone).date
    if (!slot || start.getTime() < now.getTime() + settings.noticeMinutes * 60_000 || date > addDays(today, settings.daysAhead)) {
      throw conflict({ key: 'calendars.errors.cannotBook' }, 'This time cannot be booked')
    }
    const buffer = settings.bufferMinutes * 60_000
    const [taken] = await tx.select({ value: count() }).from(calendarBookings).where(and(
      eq(calendarBookings.calendarId, row!.id),
      ne(calendarBookings.status, 'canceled'),
      lt(calendarBookings.startsAt, new Date(slot.end.getTime() + buffer)),
      gt(calendarBookings.endsAt, new Date(slot.start.getTime() - buffer))
    ))
    if ((taken?.value ?? 0) >= settings.capacity) throw conflict({ key: 'calendars.errors.fullyBooked' }, 'This time is fully booked')
    const [booking] = await tx.insert(calendarBookings)
      .values({ calendarId: row!.id, startsAt: slot.start, endsAt: slot.end, source, reference: input.reference })
      .returning()
    return toBooking(booking!)
  })
}

/**
 * Frees a booking's place. NOT_FOUND for an unknown booking, or another plugin's; canceling twice is fine. Runs in
 * `ctx.db`'s transaction when it is one.
 */
export async function cancelBooking(ctx: ServiceContext, id: string): Promise<CalendarBooking> {
  const source = await callingPlugin(ctx)
  const key = normalizeUuid(id)
  const [row] = key
    ? await ctx.db.update(calendarBookings).set({ status: 'canceled' }).where(and(eq(calendarBookings.id, key), eq(calendarBookings.source, source))).returning()
    : []
  if (!row) throw notFound({ key: 'calendars.errors.bookingNotFound' }, 'Booking not found')
  return toBooking(row)
}

// A plugin's calendars with their bookings, backed up and forgotten when it is uninstalled (review foundation 1): the
// bookings go with their calendars (cascade), or a reinstall would find those times still taken.
registerPluginOwnedData({
  key: 'calendars',
  backup: async (db, plugin): Promise<Record<string, unknown[]>> => {
    const own = await db.select().from(calendarsTable).where(eq(calendarsTable.source, plugin))
    const bookings = own.length ? await db.select().from(calendarBookings).where(inArray(calendarBookings.calendarId, own.map(calendar => calendar.id))) : []
    return own.length ? { [getTableName(calendarsTable)]: own, [getTableName(calendarBookings)]: bookings } : {}
  },
  forget: async (tx, plugin) => ({ calendars: (await tx.delete(calendarsTable).where(eq(calendarsTable.source, plugin)).returning({ id: calendarsTable.id })).length })
})
