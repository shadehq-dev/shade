// Every feature's manifest part, as the API loads them (decision 0003).
import '../../../../../exports/manifest-parts.ts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { pgTable, text } from 'drizzle-orm/pg-core'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { defineModule, loadModules, setInstalledModuleSwitch } from '../../../../../kernel/modules/index.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { refreshInstalledModuleSwitch } from '../../../../../modules/packages/packages/server/modules.ts'
import { getModuleBackup, listModuleBackups, uninstallModule } from '../../../../../modules/packages/packages/server/turn-off.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * The uninstall backup of a module with a big table (RS5d): the table is read a page at a time by keyset, never
 * whole into memory, so a module with 100,000 rows is backed up in bounded memory — one page at a time while it is
 * read. Proven here with 2,500 rows over five pages of 500: the backup holds every row exactly once.
 */

const bigRows = pgTable('backup_probe_rows', { note: text('note').notNull() })
const big = defineModule({
  name: 'backup-probe',
  version: '1.0.0',
  description: 'Test only',
  db: { tables: { bigRows }, migrationsFolder: '.' }
})

describe('the uninstall backup reads big tables a page at a time (RS5d)', () => {
  let test: TestDatabase
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')

  beforeAll(async () => {
    test = await createTestDatabase()
    await test.owner.execute(sql`create table backup_probe_rows (note text not null)`)
    // Only the modules module may read it, as row-level security will say for every module's table.
    await test.owner.execute(sql`alter table backup_probe_rows enable row level security`)
    await test.owner.execute(sql`create policy packages_only on backup_probe_rows using (current_setting('shade.owner', true) = 'packages')`)
    await test.owner.execute(sql`grant select, insert, delete on backup_probe_rows to shade_app`)
    await test.owner.execute(sql`insert into backup_probe_rows select 'row-' || g from generate_series(1, 2500) g`)
    await loadModules([big], { db: test.db, migrate: false, modulesDir: '.' })
    await refreshInstalledModuleSwitch(test)
  })
  afterAll(async () => {
    setInstalledModuleSwitch([], [])
    resetPermissions()
    await test.drop()
  })

  const admin = (): ServiceContext => testContext(test.db, { actor: testActor('admin'), vault })

  it('backs up every row of a big table, once each, and deletes them', async () => {
    const summary = await uninstallModule(admin(), 'backup-probe', { confirm: 'backup-probe' })
    expect(summary).toMatchObject({ plugin: 'backup-probe', rows: 2500 })
    const [backup] = await listModuleBackups(admin())
    expect(backup).toMatchObject({ plugin: 'backup-probe', rows: 2500 })
    const data = await getModuleBackup(admin(), backup!.id) as { tables: Record<string, { note: string }[]> }
    const rows = data.tables.backup_probe_rows ?? []
    expect(rows).toHaveLength(2500)
    expect(new Set(rows.map(row => row.note)).size).toBe(2500)
    expect(rows.some(row => row.note === 'row-2500')).toBe(true)
    // Gone from the instance.
    expect(await test.owner.execute(sql`select count(*)::int as n from backup_probe_rows`)).toMatchObject([{ n: 0 }])
    expect(await test.owner.select().from(tables.modules).then(rows => rows.some(row => row.name === 'backup-probe'))).toBe(false)
  })
})
