import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../testing/migrations.ts'
import { TEST_DATABASE_URL } from '../../kernel/db/testing.ts'

/*
 * Provider settings are `provider_settings` (migration 0031, naming pull request 14, decision 0004 point 18): a
 * database migrated up to 0030, with settings and a sealed secret as they were written before, and the audit entries
 * of a settings change, then the migration. The table and its keys are renamed and the rows and who saved them stay;
 * the entries of a settings change take the target type `provider`, and no other entry changes.
 */

const ADMIN = '11111111-1111-4111-8111-111111111111'

describe.skipIf(!TEST_DATABASE_URL)('capability_settings renamed to provider_settings (migration 0031)', () => {
  let before: DatabaseBefore

  beforeAll(async () => {
    before = await databaseBefore('0031_providers_settings_renamed')
    await before.query(`insert into team_members (id, email, name, role) values ('${ADMIN}', 'admin@example.test', 'Ada Admin', 'admin')`)
    await before.query(`insert into capability_settings (name, settings, secrets, updated_by) values
      ('email', '{"driver": "smtp"}', '{"smtpPassword": "sealed"}', '${ADMIN}'),
      ('user-accounts', '{"enabled": true}', '{}', '${ADMIN}'),
      ('retention', '{"days": {"audit": 365}}', '{}', null)`)
    await before.query(`insert into audit_log (actor_name, action, target_type, target_id, summary, via) values
      ('Ada Admin', 'settings.update', 'service', 'email', 'Updated the email settings (smtp)', 'admin'),
      ('Ada Admin', 'settings.update', 'service', 'retention', 'Changed how long data is kept', 'admin'),
      ('Ada Admin', 'settings.update', 'settings', null, 'Changed the site settings', 'admin'),
      ('Ada Admin', 'services.approve', 'service', 'mailer', 'Approved the service mailer', 'admin')`)
    await before.migrate()
  })

  afterAll(async () => {
    await before?.drop()
  })

  it('keeps every row under the new name', async () => {
    expect(await before.query(`select name, settings, secrets, updated_by from provider_settings order by name`)).toEqual([
      { name: 'email', settings: { driver: 'smtp' }, secrets: { smtpPassword: 'sealed' }, updated_by: ADMIN },
      { name: 'retention', settings: { days: { audit: 365 } }, secrets: {}, updated_by: null },
      { name: 'user-accounts', settings: { enabled: true }, secrets: {}, updated_by: ADMIN }
    ])
    expect(await before.query(`select to_regclass('capability_settings') as old`)).toEqual([{ old: null }])
  })

    // Postgres 18 lists each NOT NULL as a constraint too, named after the table it was made in and kept so across a
    // rename: not a key, so left out.
  it('renames its keys, and the foreign key still clears who saved them', async () => {
    expect(await before.query(`select conname from pg_constraint where conrelid = 'provider_settings'::regclass and contype <> 'n' order by conname`)).toEqual([
      { conname: 'provider_settings_pkey' },
      { conname: 'provider_settings_updated_by_team_members_id_fk' }
    ])
    await before.query(`delete from team_members where id = '${ADMIN}'`)
    expect(await before.query(`select updated_by from provider_settings where name = 'email'`)).toEqual([{ updated_by: null }])
  })

  it('gives the audit entries of a settings change the target type provider, and leaves the others alone', async () => {
    expect(await before.query(`select action, target_type, target_id from audit_log order by summary`)).toEqual([
      { action: 'services.approve', target_type: 'service', target_id: 'mailer' },
      { action: 'settings.update', target_type: 'provider', target_id: 'retention' },
      { action: 'settings.update', target_type: 'settings', target_id: null },
      { action: 'settings.update', target_type: 'provider', target_id: 'email' }
    ])
  })
})
