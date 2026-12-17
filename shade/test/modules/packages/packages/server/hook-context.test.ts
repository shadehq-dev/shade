// Every feature's manifest part, as the API loads them (decision 0003).
import '../../../../../exports/manifest-parts.ts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { PgTransaction, pgTable, text } from 'drizzle-orm/pg-core'
import { afterCommit, moduleOfContext, principalActorOf, type ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { asOwner } from '../../../../../kernel/data/scoped.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { defineModule, loadModules, setInstalledModuleSwitch } from '../../../../../kernel/modules/index.ts'
import { moduleRowTables } from '../../../../../kernel/modules/row-tables.ts'
import { applyRowSecurity } from '../../../../../kernel/upgrades/row-security.ts'
import { moduleKv } from '../../../../../modules/kv/kv/server/kv.ts'
import { refreshInstalledModuleSwitch } from '../../../../../modules/packages/packages/server/modules.ts'
import { getModuleImpact, setModuleEnabled, turnOffModule, uninstallModule } from '../../../../../modules/packages/packages/server/turn-off.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * Whose context a module's guards and lifecycle hooks get (decision 0011 point 16): the team member's rights, made for
 * the module, so under row-level security they reach its own rows and no one else's.
 */

const keeperRows = pgTable('keeper_rows', { note: text('note').notNull() })
const neighbourRows = pgTable('neighbour_rows', { note: text('note').notNull() })

interface Seen { plugin: string | null, role: string | undefined, own: number, other: number, otherWrite: string, inTransaction: boolean }
const seen: Record<string, Seen> = {}
const committed: string[] = []

async function look(ctx: ServiceContext, hook: string): Promise<Seen> {
  const found: Seen = {
    plugin: moduleOfContext(ctx),
    role: principalActorOf(ctx)?.role,
    own: (await ctx.db.select().from(keeperRows)).length,
    other: (await ctx.db.select().from(neighbourRows)).length,
    // In a savepoint, so a refusal leaves an outer transaction usable.
    otherWrite: await ctx.db.transaction(tx => tx.insert(neighbourRows).values({ note: hook }))
      .then(() => 'written', (error: { cause?: Error }) => error.cause?.message ?? String(error)),
    inTransaction: ctx.db instanceof PgTransaction
  }
  seen[hook] = found
  return found
}

/** The guard's answers, one per call: the check before the switch, then the one in its transaction. */
const guarded: Seen[] = []
const keeper = defineModule({
  name: 'keeper',
  version: '1.0.0',
  description: 'Test only',
  capabilities: { kv: { data: { purpose: 'That it was switched on', personal: 'none' } } },
  db: { tables: { keeperRows }, migrationsFolder: 'migrations' },
  guards: async (ctx) => {
    const found = await look(ctx, 'guards')
    guarded.push(found)
    return found.own > 1 ? [{ level: 'block', message: `${found.own} rows are still open.` }] : []
  },
  onEnable: async (ctx) => {
    await moduleKv(ctx).set('enabled', true)
    await ctx.db.insert(keeperRows).values({ note: 'enabled' })
    await look(ctx, 'onEnable')
  },
  onDisable: async ctx => void await look(ctx, 'onDisable'),
  onUninstall: async (ctx) => {
    await look(ctx, 'onUninstall')
    await afterCommit(ctx, () => void committed.push('uninstall'))
  }
})
const neighbour = defineModule({
  name: 'neighbour',
  version: '1.0.0',
  description: 'Test only',
  db: { tables: { neighbourRows }, migrationsFolder: 'migrations' }
})

describe('the context of a plugin\'s guards and lifecycle hooks', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadModules([keeper, neighbour], { db: test.db, migrate: false, modulesDir: '.' })
    await test.owner.execute(sql`create table keeper_rows (note text not null)`)
    await test.owner.execute(sql`create table neighbour_rows (note text not null)`)
    await applyRowSecurity(test.owner, [keeper, neighbour].flatMap(moduleRowTables))
    await asOwner(test.db, 'package:neighbour').insert(neighbourRows).values({ note: 'theirs' })
    await refreshInstalledModuleSwitch(test)
  })
  afterAll(async () => {
    setInstalledModuleSwitch([], [])
    resetPermissions()
    await test.drop()
  })

  const admin = (): ServiceContext => testContext(test.db)
  /** Made for the module, acting as the admin: its own rows, never another module's. */
  const own = (rows: number) => ({ plugin: 'keeper', role: 'admin', own: rows, other: 0, otherWrite: expect.stringContaining('row-level security') })
  const rows = () => asOwner(test.db, 'package:keeper').select().from(keeperRows)

  it('gives onEnable the plugin\'s own tables and kv', async () => {
    await setModuleEnabled(admin(), 'keeper', { enabled: true })
    expect(seen.onEnable).toMatchObject(own(1))
  })

  it('gives the guards the plugin\'s rows, and again inside the switch\'s transaction', async () => {
    expect((await getModuleImpact(admin(), 'keeper')).guards).toEqual([])
    // Business that comes in between the first check and the one under the switch's lock still blocks.
    let calls = 0
    const check = keeper.guards!
    keeper.guards = async (ctx) => {
      if (++calls === 2) await ctx.db.insert(keeperRows).values({ note: 'meanwhile' })
      return check(ctx)
    }
    await expect(turnOffModule(admin(), 'keeper', {})).rejects.toThrow('2 rows are still open.')
    expect(guarded.at(-1)).toMatchObject({ ...own(2), inTransaction: true })
    // Rolled back with the switch.
    expect(await rows()).toHaveLength(1)
    keeper.guards = check
  })

  it('switches off after the guards passed in the transaction, and gives onDisable the same', async () => {
    guarded.length = 0
    // The audit entry and the events are written by core after the re-check, in the same transaction: not as the module.
    await expect(turnOffModule(admin(), 'keeper', {})).resolves.toMatchObject({ enabled: false })
    expect(guarded[1]).toMatchObject({ ...own(1), inTransaction: true })
    expect(seen.onDisable).toMatchObject(own(1))
  })

  it('gives onUninstall the plugin\'s rows, inside the uninstall\'s transaction', async () => {
    await expect(uninstallModule(admin(), 'keeper', { confirm: 'keeper' })).resolves.toMatchObject({ plugin: 'keeper' })
    expect(seen.onUninstall).toMatchObject({ ...own(1), inTransaction: true })
    expect(committed).toEqual(['uninstall'])
    expect(await rows()).toEqual([])
    expect(await asOwner(test.db, 'package:neighbour').select().from(neighbourRows)).toEqual([{ note: 'theirs' }])
  })
})
