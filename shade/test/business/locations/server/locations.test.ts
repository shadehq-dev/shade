import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createLocation, deleteLocation, listLocations, mainLocation, updateLocation } from '../../../../business/locations/server/locations.ts'
import * as tables from '../../../../exports/tables-all.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

describe('locations (decision 0055 point 7.3)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.locations, tables.auditLog]) await test.db.delete(table)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'Admin' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })

  const address = (city: string) => ({ line1: 'Dorpsstraat 1', postalCode: '1234ab', city, country: 'NL' })

  it('makes the first location the main one, writes its postcode the country’s way, and audits', async () => {
    expect(await mainLocation(ctx())).toBeNull()
    const first = await createLocation(ctx(), { name: 'Voorbeeld', address: address('Utrecht') })
    expect(first).toMatchObject({ main: true, address: { postalCode: '1234 AB', city: 'Utrecht', country: 'NL' } })
    const second = await createLocation(ctx(), { name: 'Voorbeeld Gouda', address: address('Gouda') })
    expect(second.main).toBe(false)
    expect((await mainLocation(ctx()))?.id).toBe(first.id)
    expect((await test.db.select().from(tables.auditLog)).map(entry => entry.action)).toEqual(['locations.create', 'locations.create'])
  })

  it('keeps exactly one main location as it moves and as locations go', async () => {
    const first = await createLocation(ctx(), { name: 'A', address: address('Utrecht') })
    const second = await createLocation(ctx(), { name: 'B', address: address('Gouda') })
    const third = await createLocation(ctx(), { name: 'C', address: address('Delft'), main: true })
    expect((await mainLocation(ctx()))?.id).toBe(third.id)
    // The main one stays main whatever is sent.
    await updateLocation(ctx(), third.id, { name: 'C', address: address('Delft'), main: false })
    expect((await mainLocation(ctx()))?.id).toBe(third.id)
    await updateLocation(ctx(), first.id, { name: 'A', address: address('Utrecht'), main: true })
    expect((await listLocations(ctx())).map(location => [location.name, location.main])).toEqual([['A', true], ['B', false], ['C', false]])
    await deleteLocation(ctx(), first.id)
    expect((await mainLocation(ctx()))?.id).toBe(second.id)
  })

  it('refuses a postcode of another country, a change made meanwhile, and editors', async () => {
    await expect(createLocation(ctx(), { name: 'A', address: { ...address('Utrecht'), postalCode: '10115' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    const location = await createLocation(ctx(), { name: 'A', address: address('Utrecht') })
    await updateLocation(ctx(), location.id, { name: 'A2', address: address('Utrecht') })
    await expect(updateLocation(ctx(), location.id, { name: 'A3', address: address('Utrecht'), baseUpdatedAt: location.updatedAt })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(createLocation(ctx('editor'), { name: 'B', address: address('Gouda') })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(deleteLocation(ctx('editor'), location.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listLocations(ctx('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(deleteLocation(ctx(), '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
