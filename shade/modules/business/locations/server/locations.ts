import { asc, desc, eq, ne } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type * as z from 'zod'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { advisoryLock } from '../../../../kernel/db/locks.ts'
import { assertUnchangedSince, notFound, parseInput } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { normalizeUuid, toIso } from '../../../../kernel/service-helpers.ts'
import { normalizePostcode } from '../shared/addresses.ts'
import { LocationInput, UpdateLocationInput, type Location } from '../shared/locations.ts'
import { locations } from './locations.sql.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * Locations (decision 0002 point 21.3): the places of the business with their addresses, on the Locations screen in
 * Settings. Admins change them (`settings.update`), the team reads them (`settings.read`), and modules read them
 * through the SDK (`mainLocation`: the seller on a shop's invoices). There is one main location whenever there are
 * any: the first one added, or the one an admin chose; removing it makes the oldest of the rest the main one.
 */

type LocationRow = typeof locations.$inferSelect

const toLocation = (row: LocationRow): Location => ({
  id: row.id,
  name: row.name,
  address: {
    line1: row.line1,
    ...(row.line2 ? { line2: row.line2 } : {}),
    postalCode: row.postalCode,
    city: row.city,
    ...(row.region ? { region: row.region } : {}),
    country: row.country
  },
  main: row.main,
  createdAt: toIso(row.createdAt),
  updatedAt: toIso(row.updatedAt)
})

const columnsOf = (input: LocationInput) => ({
  name: input.name,
  line1: input.address.line1,
  line2: input.address.line2 || null,
  postalCode: normalizePostcode(input.address.country, input.address.postalCode),
  city: input.address.city,
  region: input.address.region || null,
  country: input.address.country
})

/** Changes to which location is main wait for each other: there is always exactly one. */
const lockMain = (tx: DbOrTx) => advisoryLock(tx, 'locations:main')

const notFoundError = () => notFound({ key: 'locations.errors.notFound' }, 'Location not found')

/** Every location, the main one first, then the oldest. Permission `settings.read`. */
export async function listLocations(ctx: ServiceContext): Promise<Location[]> {
  assertCan(ctx.actor, 'settings.read')
  const rows = await db(ctx).select().from(locations).orderBy(desc(locations.main), asc(locations.createdAt), asc(locations.id))
  return rows.map(toLocation)
}

/**
 * The business's main location: its own address, the seller on an invoice. Null while no location is added. For
 * trusted modules' code (the SDK's `mainLocation`), in the caller's transaction when there is one.
 */
export async function mainLocation(ctx: { db: DbOrTx }): Promise<Location | null> {
  const [row] = await db(ctx).select().from(locations).where(eq(locations.main, true))
  return row ? toLocation(row) : null
}

/**
 * Adds a location. Permission `settings.update`. VALIDATION for an address whose postcode is not its country's. The
 * first location is the main one; `main` makes a later one main instead of the one before. Audited (`locations.create`).
 */
export async function createLocation(ctx: ServiceContext, input: z.input<typeof LocationInput>): Promise<Location> {
  assertCan(ctx.actor, 'settings.update')
  const parsed = parseInput(LocationInput, input)
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockMain(tx)
    const [current] = await tx.select({ id: locations.id }).from(locations).where(eq(locations.main, true))
    const main = !current || parsed.main === true
    if (current && main) await tx.update(locations).set({ main: false }).where(eq(locations.id, current.id))
    const [row] = await tx.insert(locations).values({ ...columnsOf(parsed), main }).returning()
    await recordAudit(withDb(ctx, tx), ctx, { action: 'locations.create', targetType: 'location', targetId: row!.id, summary: `Added the location ${row!.name}`, meta: { country: row!.country, main } })
    return row!
  })
  return toLocation(row)
}

/**
 * Changes a location. Permission `settings.update`. `main: true` makes it the main one; the main one stays main
 * whatever is sent (another is made main instead). NOT_FOUND, also for one removed meanwhile; CONFLICT when
 * `baseUpdatedAt` is sent and it changed since. Audited (`locations.update`).
 */
export async function updateLocation(ctx: ServiceContext, id: string, input: z.input<typeof UpdateLocationInput>): Promise<Location> {
  assertCan(ctx.actor, 'settings.update')
  const parsed = parseInput(UpdateLocationInput, input)
  const key = normalizeUuid(id)
  if (!key) throw notFoundError()
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockMain(tx)
    const [current] = await tx.select().from(locations).where(eq(locations.id, key)).for('update')
    if (!current) throw notFoundError()
    assertUnchangedSince(parsed.baseUpdatedAt, current.updatedAt)
    const main = current.main || parsed.main === true
    if (main && !current.main) await tx.update(locations).set({ main: false }).where(eq(locations.main, true))
    const [row] = await tx.update(locations).set({ ...columnsOf(parsed), main, updatedAt: new Date() }).where(eq(locations.id, key)).returning()
    await recordAudit(withDb(ctx, tx), ctx, { action: 'locations.update', targetType: 'location', targetId: key, summary: `Changed the location ${row!.name}`, meta: { country: row!.country, main } })
    return row!
  })
  return toLocation(row)
}

/**
 * Removes a location. Permission `settings.update`. Removing the main one makes the oldest of the rest main. What a
 * module issued with its address (an invoice) keeps the address as it was. Audited (`locations.delete`).
 */
export async function deleteLocation(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const key = normalizeUuid(id)
  if (!key) throw notFoundError()
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockMain(tx)
    const [row] = await tx.delete(locations).where(eq(locations.id, key)).returning()
    if (!row) throw notFoundError()
    if (row.main) {
      const [next] = await tx.select({ id: locations.id }).from(locations).where(ne(locations.id, key)).orderBy(asc(locations.createdAt), asc(locations.id)).limit(1)
      if (next) await tx.update(locations).set({ main: true }).where(eq(locations.id, next.id))
    }
    await recordAudit(withDb(ctx, tx), ctx, { action: 'locations.delete', targetType: 'location', targetId: key, summary: `Removed the location ${row.name}`, meta: { country: row.country, main: row.main } })
  })
}
