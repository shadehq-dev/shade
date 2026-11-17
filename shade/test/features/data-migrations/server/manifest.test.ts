import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadPlugins } from '../../../../exports/plugins.ts'
import * as tables from '../../../../exports/tables.ts'
import { systemContext, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { definePlugin, type ShadePlugin } from '../../../../kernel/plugins/define.ts'
import { setUntrustedPlugins, validatePlugin } from '../../../../kernel/plugins/loader.ts'
import { pluginOwnedData } from '../../../../kernel/plugins/owned-data.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { dataMigrationIds, queueDataMigrations } from '../../../../features/data-migrations/server/index.ts'
import '../../../../features/data-migrations/server/manifest.ts'
import { runQueuedJobs } from '../../../../features/queue/server/queue.ts'
import { createProbeRows, fillTask, probeRowsFilled } from '../../../testing/fixtures/data-migrations.ts'

/*
 * A trusted plugin's data migrations (decision 0002 point 6.1; decision 0049 point 9.2): the manifest part `dataMigrations`
 * (or its earlier name `dataTasks`), checked when the plugin loads, run as the plugin's own actor and forgotten when it is uninstalled.
 */

const run = async () => ({ cursor: null, done: true, processed: 0 })
const plugin = (dataMigrations: unknown): ShadePlugin => ({ name: 'shop', version: '1.0.0', description: 'A shop', dataMigrations } as unknown as ShadePlugin)

describe('the manifest part contractAfter (decision 0049 point 9.2)', () => {
  const contracting = (contractAfter: unknown, more: Record<string, unknown> = {}): ShadePlugin => ({ name: 'shop', version: '2.0.0', description: 'A shop', contractAfter, ...more } as unknown as ShadePlugin)

  it('takes the plugin\'s own data migrations by short name, each with a whole version from 1', () => {
    expect(() => validatePlugin(contracting({ prices: 2 }))).not.toThrow()
    expect(() => validatePlugin(contracting({ prices: 0 }))).toThrow('contractAfter\'s prices must be a whole version from 1')
    expect(() => validatePlugin(contracting({ 'shop:prices': 1 }))).toThrow('not a data migration\'s short name')
  })

  it('is refused on an untrusted plugin, which has no data migrations to wait for', () => {
    expect(() => setUntrustedPlugins([contracting({ prices: 1 }, { name: 'sandboxed-shop', sandbox: true })])).toThrow('an untrusted plugin may not have contractAfter')
  })
})

describe('the manifest part dataMigrations', () => {
  it('takes migrations by short name, each with a whole version from 1, its run and an optional pause', () => {
    expect(() => validatePlugin(plugin({ prices: { version: 1, run, pauseMs: 0 } }))).not.toThrow()
    expect(() => validatePlugin(plugin([{ version: 1, run }]))).toThrow('dataMigrations must be { <name>: { version, run } }')
    expect(() => validatePlugin(plugin({ Prices: { version: 1, run } }))).toThrow('data migration "Prices" must be a short key')
    expect(() => validatePlugin(plugin({ prices: { version: 0, run } }))).toThrow('data migration "prices" must be { version, run(ctx, { cursor, signal }) }, its version a whole number from 1')
    expect(() => validatePlugin(plugin({ prices: { version: 1.5, run } }))).toThrow('its version a whole number from 1')
    expect(() => validatePlugin(plugin({ prices: { version: 1 } }))).toThrow('its version a whole number from 1')
    expect(() => validatePlugin(plugin({ prices: { version: 1, run, pauseMs: 120_000 } }))).toThrow('data migration "prices" has a pauseMs that is not a whole number from 0 to 60000')
    expect(() => validatePlugin(plugin({ prices: { version: 1, run, batch: 10 } }))).toThrow('data migration "prices" has keys SHADE does not know: batch')
  })

  it('reads dataTasks as its earlier name, and refuses a plugin that declares both', () => {
    const earlier = (dataTasks: unknown): ShadePlugin => ({ name: 'shop', version: '1.0.0', description: 'A shop', dataTasks } as unknown as ShadePlugin)
    expect(() => validatePlugin(earlier({ prices: { version: 1, run } }))).not.toThrow()
    expect(() => validatePlugin(earlier([{ version: 1, run }]))).toThrow('dataTasks must be { <name>: { version, run } }')
    expect(() => validatePlugin({ ...earlier({ prices: { version: 1, run } }), dataMigrations: { prices: { version: 1, run } } } as ShadePlugin)).toThrow('declare dataMigrations only: dataTasks is its earlier name')
  })
})

describe.skipIf(!TEST_DATABASE_URL)('a plugin\'s data migrations (decision 0002 point 6.1)', () => {
  let test: TestDatabase
  const actors: (string | undefined)[] = []
  const shop = definePlugin({
    name: 'shop',
    version: '1.0.0',
    description: 'Fills its prices in the background',
    dataMigrations: { prices: fillTask(10, { afterWrite: ctx => void actors.push(ctx.actor?.name) }) }
  })
  beforeAll(async () => {
    test = await createTestDatabase()
    await createProbeRows(test.db, 15)
    await loadPlugins([shop], { db: test.db, migrate: false, pluginsDir: '.' })
    setPluginSwitch(['shop'], ['shop'])
  })
  afterAll(async () => {
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    setPluginSwitch([], [])
    await test.drop()
  })
  const ctx = (): ServiceContext => systemContext({ db: test.db, actor: null, via: 'cli' } as unknown as ServiceContext, 'queue')

  it('queues the task at start, runs it batch by batch as the plugin, and forgets it when the plugin is uninstalled', async () => {
    expect(dataMigrationIds()).toContain('shop:prices')
    expect(await queueDataMigrations(ctx())).toEqual(['shop:prices'])
    for (let round = 0; round < 5; round++) await runQueuedJobs(ctx(), 1, new Date(Date.now() + 3600_000))
    const [row] = await test.db.select().from(tables.dataMigrationsTable).where(eq(tables.dataMigrationsTable.id, 'shop:prices'))
    expect(row).toMatchObject({ state: 'done', processed: 15, total: 15 })
    expect(actors).toEqual(['plugin:shop', 'plugin:shop'])
    expect(await probeRowsFilled(test.db)).toEqual({ filled: 15, twice: 0 })

    // While the plugin is off its task waits, however often it is claimed: no try is counted and nothing fails.
    setPluginSwitch(['shop'], [])
    expect(await queueDataMigrations(ctx())).toEqual([])
    const off = definePlugin({ name: 'shop', version: '1.0.0', description: 'Again, under the earlier name', dataTasks: { prices: fillTask(10, {}, 2) } })
    await loadPlugins([off], { db: test.db, migrate: false, pluginsDir: '.' })
    expect(await queueDataMigrations(ctx())).toEqual(['shop:prices'])
    for (let attempt = 1; attempt <= 8; attempt++) await runQueuedJobs(ctx(), attempt, new Date(Date.now() + 3600_000))
    const [waiting] = await test.db.select().from(tables.dataMigrationsTable).where(eq(tables.dataMigrationsTable.id, 'shop:prices'))
    expect(waiting).toMatchObject({ version: 2, state: 'pending', processed: 0, attempts: 0, lastError: null })
    setPluginSwitch(['shop'], ['shop'])
    for (let round = 0; round < 5; round++) await runQueuedJobs(ctx(), 1, new Date(Date.now() + 3600_000))
    const [done] = await test.db.select().from(tables.dataMigrationsTable).where(eq(tables.dataMigrationsTable.id, 'shop:prices'))
    expect(done).toMatchObject({ version: 2, state: 'done', processed: 15 })

    const owned = pluginOwnedData().find(data => data.key === 'data-migrations')!
    expect(await owned.forget(test.db, 'shop')).toEqual({ dataMigrations: 1 })
    // Loaded again without it, the catalog no longer has its task.
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    expect(dataMigrationIds()).not.toContain('shop:prices')
  })
})
