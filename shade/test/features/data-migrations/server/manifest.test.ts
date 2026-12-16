import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadModules } from '../../../../exports/installed-all.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { systemContext, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { defineModule, type ShadeModule } from '../../../../kernel/modules/define.ts'
import { setUntrustedModules, validateModule } from '../../../../kernel/modules/loader.ts'
import { moduleOwnedData } from '../../../../kernel/modules/owned-data.ts'
import { setInstalledModuleSwitch } from '../../../../kernel/modules/switch.ts'
import { queueDataMigrations } from '../../../../kernel/upgrades/data-migration-runner.ts'
import { dataMigrationIds, unregisterDataMigration } from '../../../../kernel/upgrades/data-migrations.ts'
import '../../../../features/data-migrations/server/manifest.ts'
import { runQueuedJobs } from '../../../../kernel/queue/queue.ts'
import { createProbeRows, fillTask, probeRowsFilled } from '../../../testing/fixtures/data-migrations.ts'

/*
 * A trusted module's data migrations (decision 0004 point 6.1; decision 0002 point 9.2): the manifest part `dataMigrations`
 * checked when the module loads, run as the module's own actor and forgotten when it is uninstalled.
 */

const run = async () => ({ cursor: null, done: true, processed: 0 })
const plugin = (dataMigrations: unknown): ShadeModule => ({ name: 'shop', version: '1.0.0', description: 'A shop', dataMigrations } as unknown as ShadeModule)

describe('the manifest part contractAfter (decision 0002 point 9.2)', () => {
  const contracting = (contractAfter: unknown, more: Record<string, unknown> = {}): ShadeModule => ({ name: 'shop', version: '2.0.0', description: 'A shop', contractAfter, ...more } as unknown as ShadeModule)

  it('takes the plugin\'s own data migrations by short name, each with a whole version from 1', () => {
    expect(() => validateModule(contracting({ prices: 2 }))).not.toThrow()
    expect(() => validateModule(contracting({ prices: 0 }))).toThrow('contractAfter\'s prices must be a whole version from 1')
    expect(() => validateModule(contracting({ 'shop:prices': 1 }))).toThrow('not a data migration\'s short name')
  })

  it('is refused on an untrusted plugin, which has no data migrations to wait for', () => {
    expect(() => setUntrustedModules([contracting({ prices: 1 }, { name: 'sandboxed-shop', sandbox: true })])).toThrow('an untrusted plugin may not have contractAfter')
  })
})

describe('the manifest part dataMigrations', () => {
  it('takes migrations by short name, each with a whole version from 1, its run and an optional pause', () => {
    expect(() => validateModule(plugin({ prices: { version: 1, run, pauseMs: 0 } }))).not.toThrow()
    expect(() => validateModule(plugin([{ version: 1, run }]))).toThrow('dataMigrations must be { <name>: { version, run } }')
    expect(() => validateModule(plugin({ Prices: { version: 1, run } }))).toThrow('data migration "Prices" must be a short key')
    expect(() => validateModule(plugin({ prices: { version: 0, run } }))).toThrow('data migration "prices" must be { version, run(ctx, { cursor, signal }) }, its version a whole number from 1')
    expect(() => validateModule(plugin({ prices: { version: 1.5, run } }))).toThrow('its version a whole number from 1')
    expect(() => validateModule(plugin({ prices: { version: 1 } }))).toThrow('its version a whole number from 1')
    expect(() => validateModule(plugin({ prices: { version: 1, run, pauseMs: 120_000 } }))).toThrow('data migration "prices" has a pauseMs that is not a whole number from 0 to 60000')
    expect(() => validateModule(plugin({ prices: { version: 1, run, batch: 10 } }))).toThrow('data migration "prices" has keys SHADE does not know: batch')
  })
})

describe('a plugin\'s data migrations (decision 0004 point 6.1)', () => {
  let test: TestDatabase
  const actors: (string | undefined)[] = []
  const shop = defineModule({
    name: 'shop',
    version: '1.0.0',
    description: 'Fills its prices in the background',
    dataMigrations: { prices: fillTask(10, { afterWrite: ctx => void actors.push(ctx.actor?.name) }) }
  })
  beforeAll(async () => {
    test = await createTestDatabase()
    await createProbeRows(test.owner, 15)
    await loadModules([shop], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch(['shop'], ['shop'])
    // This test is of a module's own task: core's `references-index` and `personal-data-index` (registered at import) are not queued here.
    unregisterDataMigration('core:references-index')
<<<<<<< HEAD
    unregisterDataMigration('core:personal-data-index')
=======
    unregisterDataMigration('core:counters')
>>>>>>> e3eef1e68 (RS5h: counters kept on write)
  })
  afterAll(async () => {
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch([], [])
    await test.drop()
  })
  const ctx = (): ServiceContext => systemContext({ db: test.db, actor: null, via: 'cli' } as unknown as ServiceContext, 'queue')

  it('queues the task at start, runs it batch by batch as the plugin, and forgets it when the plugin is uninstalled', async () => {
    expect(dataMigrationIds()).toContain('shop:prices')
    expect(await queueDataMigrations(ctx())).toEqual(['shop:prices'])
    for (let round = 0; round < 5; round++) await runQueuedJobs(ctx(), 1, new Date(Date.now() + 3600_000))
    const [row] = await test.owner.select().from(tables.dataMigrationsTable).where(eq(tables.dataMigrationsTable.id, 'shop:prices'))
    expect(row).toMatchObject({ state: 'done', processed: 15, total: 15 })
    expect(actors).toEqual(['package:shop', 'package:shop'])
    expect(await probeRowsFilled(test.db)).toEqual({ filled: 15, twice: 0 })

    // While the module is off its task waits, however often it is claimed: no try is counted and nothing fails.
    setInstalledModuleSwitch(['shop'], [])
    expect(await queueDataMigrations(ctx())).toEqual([])
    const off = defineModule({ name: 'shop', version: '1.0.0', description: 'Again', dataMigrations: { prices: fillTask(10, {}, 2) } })
    await loadModules([off], { db: test.db, migrate: false, modulesDir: '.' })
    expect(await queueDataMigrations(ctx())).toEqual(['shop:prices'])
    for (let attempt = 1; attempt <= 8; attempt++) await runQueuedJobs(ctx(), attempt, new Date(Date.now() + 3600_000))
    const [waiting] = await test.owner.select().from(tables.dataMigrationsTable).where(eq(tables.dataMigrationsTable.id, 'shop:prices'))
    expect(waiting).toMatchObject({ version: 2, state: 'pending', processed: 0, attempts: 0, lastError: null })
    setInstalledModuleSwitch(['shop'], ['shop'])
    for (let round = 0; round < 5; round++) await runQueuedJobs(ctx(), 1, new Date(Date.now() + 3600_000))
    const [done] = await test.owner.select().from(tables.dataMigrationsTable).where(eq(tables.dataMigrationsTable.id, 'shop:prices'))
    expect(done).toMatchObject({ version: 2, state: 'done', processed: 15 })

    const owned = moduleOwnedData().find(data => data.key === 'data-migrations')!
    expect(await owned.forget(test.db, 'shop')).toEqual({ dataMigrations: 1 })
    // Loaded again without it, the catalog no longer has its task.
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    expect(dataMigrationIds()).not.toContain('shop:prices')
  })
})
