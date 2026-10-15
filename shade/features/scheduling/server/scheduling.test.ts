import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { and, asc, eq, ne } from 'drizzle-orm'
import { tables } from '../../../platform/db'
import { createLocalStorage } from '../../media/server/storage'
import { updateSettings } from '../../settings/server/settings'
import { availableSlots, cancelBooking, ensureCalendar, reserveSlot, updateCalendar } from './scheduling'

describe.skipIf(!TEST_DATABASE_URL)('scheduling', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const ctx = (): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'api',
    storage: createLocalStorage({ root: '.', publicBaseUrl: 'https://cms.example.org/uploads' }),
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  /** The references of a calendar's bookings that are not canceled, earliest first. */
  const booked = async (calendarId: string) => (await test.db.select().from(tables.calendarBookings)
    .where(and(eq(tables.calendarBookings.calendarId, calendarId), ne(tables.calendarBookings.status, 'canceled')))
    .orderBy(asc(tables.calendarBookings.startsAt), asc(tables.calendarBookings.reference))).map(row => row.reference)

  // Monday 12 October 2026, 08:00 in Amsterdam.
  const now = new Date('2026-10-12T06:00:00Z')

  /** Open Monday and Tuesday 09:00–11:00 in hour slots, two places each; closed Tuesday 13 October. */
  async function calendar(capacity = 2) {
    const created = await ensureCalendar(ctx(), 'appointments', 'default', 'Afspraken')
    return updateCalendar(ctx(), created.id, {
      slotMinutes: 60,
      capacity,
      week: [[{ from: '09:00', to: '11:00' }], [{ from: '09:00', to: '11:00' }], [], [], [], [], []],
      closed: [{ date: '2026-10-13', note: 'Studiedag' }],
      noticeMinutes: 120,
      daysAhead: 14
    }, now)
  }

  it('creates a plugin\'s calendar once, closed until it gets hours', async () => {
    const first = await ensureCalendar(ctx(), 'appointments', 'default', 'Afspraken')
    expect((await ensureCalendar(ctx(), 'appointments', 'default', 'Afspraken')).id).toBe(first.id)
    expect(await availableSlots(ctx(), first.id, { from: '2026-10-12', to: '2026-10-20' }, now)).toEqual([])
    await expect(updateCalendar(ctx(), first.id, { week: [[{ from: '11:00', to: '09:00' }], [], [], [], [], [], []] })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('offers slots by the week, minus closed days, short notice and days too far ahead', async () => {
    const { id } = await calendar()
    const slots = await availableSlots(ctx(), id, { from: '2026-10-12', to: '2026-11-30' }, now)
    expect(slots.map(slot => slot.start)).toEqual([
      // Monday 12th: 09:00 is within two hours' notice; 10:00 is fine. Tuesday 13th is closed.
      '2026-10-12T08:00:00.000Z',
      '2026-10-19T07:00:00.000Z',
      '2026-10-19T08:00:00.000Z',
      '2026-10-20T07:00:00.000Z',
      '2026-10-20T08:00:00.000Z',
      // Monday the 26th is past the clock change (09:00 is 08:00 UTC) and still within 14 days.
      '2026-10-26T08:00:00.000Z',
      '2026-10-26T09:00:00.000Z'
    ])
    expect(slots[0]).toEqual({ start: '2026-10-12T08:00:00.000Z', end: '2026-10-12T09:00:00.000Z', left: 2 })
  })

  it('reserves places until a slot is full, and frees them when canceled', async () => {
    const { id } = await calendar(2)
    const start = '2026-10-19T07:00:00.000Z'
    const first = await reserveSlot(ctx(), { calendarId: id, start, source: 'appointments', reference: 'a1' }, now)
    expect(first).toMatchObject({ start, end: '2026-10-19T08:00:00.000Z', status: 'confirmed' })
    expect((await availableSlots(ctx(), id, { from: '2026-10-19', to: '2026-10-19' }, now))[0]!.left).toBe(1)

    await reserveSlot(ctx(), { calendarId: id, start, source: 'appointments', reference: 'a2' }, now)
    await expect(reserveSlot(ctx(), { calendarId: id, start, source: 'appointments', reference: 'a3' }, now)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await availableSlots(ctx(), id, { from: '2026-10-19', to: '2026-10-19' }, now)).map(slot => slot.start)).toEqual(['2026-10-19T08:00:00.000Z'])

    await cancelBooking(ctx(), first.id, 'appointments')
    expect(await booked(id)).toEqual(['a2'])
    await reserveSlot(ctx(), { calendarId: id, start, source: 'appointments', reference: 'a3' }, now)
  })

  it('never overbooks the last place, however many ask at once', async () => {
    const { id } = await calendar(1)
    const start = '2026-10-20T08:00:00.000Z'
    const results = await Promise.allSettled(Array.from({ length: 5 }, (_, index) => reserveSlot(ctx(), { calendarId: id, start, source: 'appointments', reference: `r${index}` }, now)))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  })

  it('refuses times that are not slots: closed, off the grid, too soon or too far', async () => {
    const { id } = await calendar()
    const refuse = (start: string) => expect(reserveSlot(ctx(), { calendarId: id, start, source: 'appointments', reference: 'x' }, now)).rejects.toMatchObject({ code: 'CONFLICT' })
    await refuse('2026-10-13T07:00:00.000Z') // closed Tuesday
    await refuse('2026-10-19T07:30:00.000Z') // not a slot start
    await refuse('2026-10-12T07:00:00.000Z') // within the notice
    await refuse('2026-11-02T08:00:00.000Z') // more than 14 days ahead
    await refuse('2026-10-21T07:00:00.000Z') // Wednesday: closed by the week
  })

  it('keeps its hours in the site\'s time zone (decision 2 of section 5)', async () => {
    const { id, timeZone } = await calendar()
    expect(timeZone).toBe('Europe/Amsterdam')
    // The same 09:00 opening in London is an hour later in UTC than in Amsterdam.
    await updateSettings(ctx(), { timeZone: 'Europe/London' })
    const slots = await availableSlots(ctx(), id, { from: '2026-10-19', to: '2026-10-19' }, now)
    expect(slots.map(slot => slot.start)).toEqual(['2026-10-19T08:00:00.000Z', '2026-10-19T09:00:00.000Z'])
    await expect(updateSettings(ctx(), { timeZone: 'Mars/Olympus' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('refuses overlapping periods, gives stored overlaps each time once, and drops closed days that have passed', async () => {
    const { id } = await calendar()
    await expect(updateCalendar(ctx(), id, { week: [[{ from: '09:00', to: '11:00' }, { from: '10:00', to: '12:00' }], [], [], [], [], [], []] }, now)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'week.0' }] })
    // Saved by an older version: 10:00 lies in both periods, but is one slot.
    await test.db.update(tables.calendars).set({ settings: { slotMinutes: 60, capacity: 1, bufferMinutes: 0, week: [[{ from: '09:00', to: '11:00' }, { from: '10:00', to: '12:00' }], [], [], [], [], [], []], closed: [], noticeMinutes: 0, daysAhead: 14 } }).where(eq(tables.calendars.id, id))
    expect((await availableSlots(ctx(), id, { from: '2026-10-19', to: '2026-10-19' }, now)).map(slot => slot.start)).toEqual(['2026-10-19T07:00:00.000Z', '2026-10-19T08:00:00.000Z', '2026-10-19T09:00:00.000Z'])

    const saved = await updateCalendar(ctx(), id, { closed: [{ date: '2026-10-01', note: 'Voorbij' }, { date: '2026-10-12', note: 'Vandaag' }, { date: '2026-12-25', note: 'Kerst' }] }, now)
    expect(saved.settings.closed.map(day => day.date)).toEqual(['2026-10-12', '2026-12-25'])
  })

  it('keeps the buffer free around every booking', async () => {
    const { id } = await calendar(1)
    await updateCalendar(ctx(), id, { slotMinutes: 30, capacity: 1, bufferMinutes: 30, week: [[{ from: '09:00', to: '12:00' }], [], [], [], [], [], []], noticeMinutes: 0, daysAhead: 14 }, now)
    // 10:00 booked: 09:30 and 10:30 are inside its half-hour buffer; 09:00 and 11:00 are free.
    await reserveSlot(ctx(), { calendarId: id, start: '2026-10-19T08:00:00.000Z', source: 'appointments', reference: 'b1' }, now)
    expect((await availableSlots(ctx(), id, { from: '2026-10-19', to: '2026-10-19' }, now)).map(slot => slot.start)).toEqual(['2026-10-19T07:00:00.000Z', '2026-10-19T09:00:00.000Z', '2026-10-19T09:30:00.000Z'])
    await expect(reserveSlot(ctx(), { calendarId: id, start: '2026-10-19T08:30:00.000Z', source: 'appointments', reference: 'b2' }, now)).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('keeps a plugin to its own calendar and bookings, and writes in its transaction', async () => {
    const { id } = await calendar()
    const start = '2026-10-19T07:00:00.000Z'
    await expect(reserveSlot(ctx(), { calendarId: id, start, source: 'rentals', reference: 'x' }, now)).rejects.toMatchObject({ code: 'VALIDATION' })
    const booking = await reserveSlot(ctx(), { calendarId: id, start, source: 'appointments', reference: 'a1' }, now)
    await expect(cancelBooking(ctx(), booking.id, 'rentals')).rejects.toMatchObject({ code: 'NOT_FOUND' })

    // A plugin's transaction that fails takes the reservation with it.
    await expect(test.db.transaction(async (tx) => {
      await reserveSlot(Object.create(ctx(), { db: { value: tx } }) as ServiceContext, { calendarId: id, start, source: 'appointments', reference: 'a2' }, now)
      throw new Error('the plugin could not store its record')
    })).rejects.toThrow(/could not store/)
    expect(await booked(id)).toEqual(['a1'])
  })
})
