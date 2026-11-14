import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../testing/migrations.ts'
import { TEST_DATABASE_URL } from '../../kernel/db/testing.ts'

/*
 * The plugin host tables take the glossary's words (migration 0016, naming pull request 5, decision 0004 point 18): a
 * database migrated up to 0015, with an untrusted plugin and the switch as they were written before, then the
 * migration. The tables and their keys are renamed; the rows and who installed or switched them stay.
 */

const ADMIN = '11111111-1111-4111-8111-111111111111'

describe.skipIf(!TEST_DATABASE_URL)('uploaded_plugins and plugin_uploads renamed to untrusted_plugins and untrusted_plugin_settings (migration 0016)', () => {
  let before: DatabaseBefore

  beforeAll(async () => {
    before = await databaseBefore('0016_plugin_manager_untrusted_tables_renamed')
    await before.query(`insert into team_members (id, email, name, role) values ('${ADMIN}', 'admin@example.test', 'Ada Admin', 'admin')`)
    await before.query(`insert into uploaded_plugins (name, version, manifest, code, installed_by) values
      ('notes', '1.0.0', '{"name": "notes"}', 'export default {}', '${ADMIN}')`)
    await before.query(`insert into plugin_uploads (id, allowed, updated_by) values (1, true, '${ADMIN}')`)
    await before.migrate()
  })

  afterAll(async () => {
    await before?.drop()
  })

  it('keeps every row under the new names', async () => {
    expect(await before.query(`select name, version, manifest, code, installed_by from untrusted_plugins`)).toEqual([
      { name: 'notes', version: '1.0.0', manifest: { name: 'notes' }, code: 'export default {}', installed_by: ADMIN }
    ])
    expect(await before.query(`select id, allowed, updated_by from untrusted_plugin_settings`)).toEqual([{ id: 1, allowed: true, updated_by: ADMIN }])
    expect(await before.query(`select to_regclass('uploaded_plugins') as plugins, to_regclass('plugin_uploads') as settings`))
      .toEqual([{ plugins: null, settings: null }])
  })

  // Postgres 18 lists each NOT NULL as a constraint too, named after the table it was made in: not a key, so left out.
  it('renames their keys, and the foreign keys still clear who installed or switched them', async () => {
    const keys = (table: string) => before.query(`select conname from pg_constraint where conrelid = '${table}'::regclass and contype <> 'n' order by conname`)
    expect(await keys('untrusted_plugins')).toEqual([
      { conname: 'untrusted_plugins_installed_by_team_members_id_fk' },
      { conname: 'untrusted_plugins_pkey' }
    ])
    expect(await keys('untrusted_plugin_settings')).toEqual([
      { conname: 'untrusted_plugin_settings_pkey' },
      { conname: 'untrusted_plugin_settings_updated_by_team_members_id_fk' }
    ])
    await before.query(`delete from team_members where id = '${ADMIN}'`)
    expect(await before.query(`select installed_by from untrusted_plugins`)).toEqual([{ installed_by: null }])
    expect(await before.query(`select updated_by from untrusted_plugin_settings`)).toEqual([{ updated_by: null }])
  })
})
