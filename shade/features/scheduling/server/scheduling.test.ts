import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { createLocalStorage } from '../../media/server/storage'
import { availableSlots, cancelBooking, ensureCalendar, listCalendarBookings, reserveSlot, updateCalendar } from './scheduling'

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

  // Monday 12 October 2026, 08:00 in Amsterdam.
  const now = new Date('2026-10-12T06:00:00Z')

  /** Open Monday and Tuesday 09:00–11:00 in hour slots, two places each; closed Tuesday 13 October. */
  async function calendar(capacity = 2) {
    const created = await ensureCalendar(ctx(), 'appointments', 'default', 'Afspraken')
    return updateCalendar(ctx(), created.id, {
      timeZone: 'Europe/Amsterdam',
      slotMinutes: 60,
      capacity,
      week: [[{ from: '09:00', to: '11:00' }], [{ from: '09:00', to: '11:00' }], [], [], [], [], []],
      closed: [{ date: '2026-10-13', note: 'Studiedag' }],
      noticeMinutes: 120,
      daysAhead: 14
    })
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

    await cancelBooking(ctx(), first.id)
    expect((await listCalendarBookings(ctx(), id, { from: now })).map(booking => booking.reference)).toEqual(['a2'])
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
})
