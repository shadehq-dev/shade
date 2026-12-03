import { sql } from 'drizzle-orm'
import { pgTable, text } from 'drizzle-orm/pg-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAIN_TENANT, scopedDb } from '../../../../kernel/data/scoped.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { ShadePlugin } from '../../../../kernel/plugins/define.ts'
import { pluginTables } from '../../../../features/plugin-manager/server/export-data.ts'

const notes = pgTable('export_probe_notes', { text: text('text').notNull() })
const plugin = { name: 'export-probe', db: { tables: { notes } } } as unknown as ShadePlugin

describe('a plugin\'s tables in an export', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
    // Only the plugins module may read it, as row-level security will say for every plugin's table.
    await test.owner.execute(sql`create table export_probe_notes (text text not null)`)
    await test.owner.execute(sql`insert into export_probe_notes values ('one'), ('two')`)
    await test.owner.execute(sql`alter table export_probe_notes enable row level security`)
    await test.owner.execute(sql`create policy plugins_only on export_probe_notes using (current_setting('shade.owner', true) = 'plugins')`)
    await test.owner.execute(sql`grant select on export_probe_notes to shade_app`)
  })
  afterEach(async () => {
    await test.drop()
  })

  const read = async (rows: AsyncGenerator<Record<string, unknown>>) => {
    const out: unknown[] = []
    for await (const row of rows) out.push(row)
    return out
  }

  it('reads the rows as the plugins module, whoever\'s handle it is given', async () => {
    const [table] = pluginTables(plugin)
    const exporting = scopedDb(test.db, { owner: 'instance-export', tenant: MAIN_TENANT })
    expect(await read(table!.rows(exporting))).toEqual([{ text: 'one' }, { text: 'two' }])
    // The policy holds: the same read as another module sees nothing.
    expect(await scopedDb(test.db, { owner: 'content', tenant: MAIN_TENANT }).execute(sql`select text from export_probe_notes`)).toEqual([])
  })
})
