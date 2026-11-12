import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../testing/migrations.ts'
import { TEST_DATABASE_URL } from '../../kernel/db/testing.ts'

/*
 * Capability settings are `capability_settings` (migration 0020, naming pull request 13, decision 0004 point 18): a
 * database migrated up to 0019, with settings and a sealed secret as they were written before, then the migration.
 * The table and its keys are renamed; the rows and who saved them stay.
 */

const ADMIN = '11111111-1111-4111-8111-111111111111'

describe.skipIf(!TEST_DATABASE_URL)('service_settings renamed to capability_settings (migration 0020)', () => {
  let before: DatabaseBefore

  beforeAll(async () => {
    before = await databaseBefore('0020_capabilities_settings_renamed')
    await before.query(`insert into team_members (id, email, name, role) values ('${ADMIN}', 'admin@example.test', 'Ada Admin', 'admin')`)
    await before.query(`insert into service_settings (name, settings, secrets, updated_by) values
      ('email', '{"driver": "smtp"}', '{"smtpPassword": "sealed"}', '${ADMIN}'),
      ('retention', '{"days": {"audit": 365}}', '{}', null)`)
    await before.migrate()
  })

  afterAll(async () => {
    await before?.drop()
  })

  it('keeps every row under the new name', async () => {
    expect(await before.query(`select name, settings, secrets, updated_by from capability_settings order by name`)).toEqual([
      { name: 'email', settings: { driver: 'smtp' }, secrets: { smtpPassword: 'sealed' }, updated_by: ADMIN },
      { name: 'retention', settings: { days: { audit: 365 } }, secrets: {}, updated_by: null }
    ])
    expect(await before.query(`select to_regclass('service_settings') as old`)).toEqual([{ old: null }])
  })

    // Postgres 18 lists each NOT NULL as a constraint too, named after the table it was made in and kept so across a
    // rename: not a key, so left out.
  it('renames its keys, and the foreign key still clears who saved them', async () => {
    expect(await before.query(`select conname from pg_constraint where conrelid = 'capability_settings'::regclass and contype <> 'n' order by conname`)).toEqual([
      { conname: 'capability_settings_pkey' },
      { conname: 'capability_settings_updated_by_team_members_id_fk' }
    ])
    await before.query(`delete from team_members where id = '${ADMIN}'`)
    expect(await before.query(`select updated_by from capability_settings where name = 'email'`)).toEqual([{ updated_by: null }])
  })
})
