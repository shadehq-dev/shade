import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { rootContext } from '../../../kernel/context.ts'
import { MAIN_TENANT, scopedDb } from '../../../kernel/data/scoped.ts'
import type { DbOrTx } from '../../../kernel/db/client.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { writeModuleSwitch } from '../../../kernel/modules/module-switches.ts'
import { startIdempotent } from '../../../kernel/protection/protection.ts'
import { writeCoreSettings } from '../../../kernel/providers/settings.ts'
import { defineQueue, enqueue } from '../../../kernel/queue/queue.ts'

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
describe('the kernel\'s functions that take a handle', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
    await test.owner.execute(sql`create table owners_seen (tbl text not null, owner text)`)
    await test.owner.execute(sql`create function record_owner() returns trigger language plpgsql security definer as $$
      begin insert into owners_seen values (tg_table_name, current_setting('shade.owner', true)); return null; end $$`)
    for (const table of ['queue_outbox', 'idempotency_keys', 'module_switches', 'provider_settings']) {
      await test.owner.execute(sql`create trigger record_owner after insert or update on ${sql.identifier(table)} for each row execute function record_owner()`)
    }
  })
  afterEach(async () => {
    await test.drop()
  })

  const seen = async () => (await test.owner.execute<{ tbl: string, owner: string | null }>(sql`select tbl, owner from owners_seen order by tbl`)).map(row => `${row.tbl}: ${row.owner}`)
  const writeAll = async (db: DbOrTx) => {
    await enqueue(db, queued, { text: 'one' })
    await startIdempotent(db, 'key', 'POST /test', 'hash')
    await writeModuleSwitch(db, 'content', { enabled: true })
    await db.transaction(tx => writeCoreSettings(tx, rootContext(test.db, 'test'), 'test.kernel-owner', { on: true }))
  }
  const asKernel = ['idempotency_keys: kernel', 'module_switches: kernel', 'provider_settings: kernel', 'queue_outbox: kernel']

  it('writes as the kernel when given a module\'s handle', async () => {
    await writeAll(scopedDb(test.db, { owner: 'content', tenant: MAIN_TENANT }))
    expect(await seen()).toEqual(asKernel)
  })

  it('writes as the kernel inside a module\'s transaction, which keeps its owner afterwards', async () => {
    const content = scopedDb(test.db, { owner: 'content', tenant: MAIN_TENANT })
    await content.transaction(async (tx) => {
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
})
