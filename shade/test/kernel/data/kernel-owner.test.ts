import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { inTransaction, rootContext } from '../../../kernel/context.ts'
import { MAIN_TENANT, scopedDb } from '../../../kernel/data/scoped.ts'
import type { Database } from '../../../kernel/db/client.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { writeModuleSwitch } from '../../../kernel/modules/module-switches.ts'
import { startIdempotent } from '../../../kernel/protection/protection.ts'
import { writeCoreSettings } from '../../../kernel/providers/settings.ts'
import { defineQueue, enqueue } from '../../../kernel/queue/queue.ts'
import { queueDataMigrations } from '../../../kernel/upgrades/data-migration-runner.ts'
import { registerDataMigration, unregisterDataMigration } from '../../../kernel/upgrades/data-migrations.ts'
import { recordUpgrade } from '../../../kernel/upgrades/history.ts'
import { testContext } from '../../testing/context.ts'

const queued = defineQueue<{ text: string }>({
  name: 'test.kernel-owner',
  concurrency: 1,
  retries: 0,
  backoffMs: 1000,
  timeoutMs: 1000,
  handle: async () => {},
  giveUp: async () => {}
})

/*
 * The kernel's functions that take a handle run their statements as the kernel, whoever's handle they are given: a
 * module's statements on the kernel's tables would be refused once the tables' policies are on (decision 0019 point
 * 8.1). A trigger on each table records the owner each write ran as.
 */
const KERNEL_WRITTEN = ['queue_outbox', 'idempotency_keys', 'module_switches', 'provider_settings', 'data_migrations', 'upgrade_history']

describe('the kernel\'s functions that take a handle', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
    await test.owner.execute(sql`create table owners_seen (tbl text not null, owner text)`)
    await test.owner.execute(sql`create function record_owner() returns trigger language plpgsql security definer as $$
      begin insert into owners_seen values (tg_table_name, current_setting('shade.owner', true)); return null; end $$`)
    for (const table of KERNEL_WRITTEN) {
      await test.owner.execute(sql`create trigger record_owner after insert or update on ${sql.identifier(table)} for each row execute function record_owner()`)
    }
    registerDataMigration('kernel-owner-probe', { version: 1, run: async () => ({ cursor: null, done: true, processed: 0 }) })
    // Core's own tasks (registered at import) are not queued here: the probe is.
    for (const id of ['core:references-index', 'core:personal-data-index', 'core:counters']) unregisterDataMigration(id)
  })
  afterEach(async () => {
    unregisterDataMigration('core:kernel-owner-probe')
    await test.drop()
  })

  const seen = async () => (await test.owner.execute<{ tbl: string, owner: string | null }>(sql`select tbl, owner from owners_seen order by tbl`)).map(row => `${row.tbl}: ${row.owner}`)
  const writeAll = async (db: Database) => {
    await enqueue(db, queued, { text: 'one' })
    await startIdempotent(db, 'key', 'POST /test', 'hash')
    await writeModuleSwitch(db, 'content', { enabled: true })
    await db.transaction(tx => writeCoreSettings(tx, rootContext(test.db, 'test'), 'test.kernel-owner', { on: true }))
    await queueDataMigrations(testContext(db))
  }
  /** The data migration's batch is queued in its own transaction, after the row's: two rows of the outbox. */
  const asKernel = ['data_migrations: kernel', 'idempotency_keys: kernel', 'module_switches: kernel', 'provider_settings: kernel', 'queue_outbox: kernel', 'queue_outbox: kernel']

  it('writes as the kernel when given a module\'s handle', async () => {
    await writeAll(scopedDb(test.db, { owner: 'content', tenant: MAIN_TENANT }))
    expect(await seen()).toEqual(asKernel)
  })

  it('writes as the kernel inside a module\'s transaction, which keeps its owner afterwards', async () => {
    const content = scopedDb(test.db, { owner: 'content', tenant: MAIN_TENANT })
    await inTransaction(testContext(content), async ({ db: tx }) => {
      await writeAll(tx)
      const [row] = await tx.execute<{ owner: string | null }>(sql`select current_setting('shade.owner', true) as owner`)
      expect(row!.owner).toBe('content')
    })
    expect(await seen()).toEqual(asKernel)
  })

  it('writes as the kernel when given the raw handle', async () => {
    await writeAll(test.db)
    expect(await seen()).toEqual(asKernel)
  })

  it('writes the upgrade history as the kernel, whoever\'s handle it is given', async () => {
    await recordUpgrade(scopedDb(test.db, { owner: 'content', tenant: MAIN_TENANT }), { shadeVersion: '0.1.0', modules: {}, migrations: { core: ['0000_baseline'], modules: {} }, ranBy: 'test' })
    await recordUpgrade(test.db, { shadeVersion: '0.2.0', modules: {}, migrations: { core: [], modules: {} }, ranBy: 'test' })
    expect(await seen()).toEqual(['upgrade_history: kernel', 'upgrade_history: kernel'])
  })

  it('writes inside the caller\'s transaction: when the caller fails afterwards, none of it is kept', async () => {
    const content = scopedDb(test.db, { owner: 'content', tenant: MAIN_TENANT })
    await expect(inTransaction(testContext(content), async ({ db: tx }) => {
      await writeAll(tx)
      throw new Error('the caller fails')
    })).rejects.toThrow('the caller fails')
    expect(await seen()).toEqual([])
    for (const table of KERNEL_WRITTEN) {
      const [row] = await test.owner.execute<{ rows: number }>(sql`select count(*)::int as rows from ${sql.identifier(table)}`)
      expect(row!.rows, table).toBe(0)
    }
  })
})
