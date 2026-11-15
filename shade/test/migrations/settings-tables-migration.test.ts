import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../testing/migrations.ts'
import { TEST_DATABASE_URL } from '../../kernel/db/testing.ts'

/*
 * Core's own settings leave provider_settings for their parts' tables (migration 0063, decision 0049 batch S4): a
 * database migrated up to 0062, with the rows as SHADE wrote them (one of them no longer fitting) beside the providers'
 * own and the plugin manager's secrets-rotation mark, and an audit entry of each kind of change, then the migration.
 */

const ADMIN = '11111111-1111-4111-8111-111111111111'

describe.skipIf(!TEST_DATABASE_URL)('alerts, retention and backups settings move to their own tables (migration 0063)', () => {
  let before: DatabaseBefore

  beforeAll(async () => {
    before = await databaseBefore('0063_settings_rows_move_to_their_owners')
    await before.query(`insert into team_members (id, email, name, role) values ('${ADMIN}', 'admin@example.test', 'Ada Admin', 'admin')`)
    await before.query(`insert into provider_settings (name, settings, secrets, updated_by, updated_at) values
      ('email', '{"driver": "smtp"}', '{"smtpPassword": "sealed"}', '${ADMIN}', '2026-11-01T10:00:00Z'),
      ('secrets-rotation', '{"keyId": "k2"}', '{}', null, '2026-11-01T10:00:00Z'),
      ('alerts', '{"rules": {"admins": false, "new-token": true, "broken": "no"}}', '{}', '${ADMIN}', '2026-11-02T10:00:00Z'),
      ('alerts-checked', '{"at": "2026-11-15T09:00:00.000Z", "behind": {"admins": "2026-11-15T08:59:00.000Z"}}', '{}', null, '2026-11-15T09:00:00Z'),
      ('retention', '{"days": {"audit": 365, "trash": 7, "half": 1.5, "zero": 0}}', '{}', '${ADMIN}', '2026-11-03T10:00:00Z'),
      ('backups', '{"cron": " 0 4 * * * ", "keep": {"daily": 10, "weekly": 0, "monthly": 6}}', '{}', '${ADMIN}', '2026-11-04T10:00:00Z')`)
    await before.query(`insert into audit_log (actor_name, action, target_type, target_id, summary, via) values
      ('Ada Admin', 'settings.update', 'provider', 'retention', 'Changed how long data is kept', 'admin'),
      ('Ada Admin', 'settings.update', 'provider', 'alerts', 'Changed the security alerts: admins off', 'admin')`)
    await before.migrate()
  })

  afterAll(async () => {
    await before?.drop()
  })

  it('moves the alert rules\' switches, with who switched them, leaving out a value that is not a switch', async () => {
    expect(await before.query(`select rule, enabled, updated_by, updated_at from security_alert_rules order by rule`)).toEqual([
      { rule: 'admins', enabled: false, updated_by: ADMIN, updated_at: '2026-11-02 10:00:00+00' },
      { rule: 'new-token', enabled: true, updated_by: ADMIN, updated_at: '2026-11-02 10:00:00+00' }
    ])
  })

  it('moves when the alerts last looked and the rules still behind', async () => {
    expect(await before.query(`select id, checked_at, behind from security_alert_checks`)).toEqual([
      { id: true, checked_at: '2026-11-15 09:00:00+00', behind: { admins: '2026-11-15T08:59:00.000Z' } }
    ])
  })

  it('moves the retention periods in whole days, leaving out what no longer fits', async () => {
    expect(await before.query(`select kind, days, updated_by from retention_periods order by kind`)).toEqual([
      { kind: 'audit', days: 365, updated_by: ADMIN },
      { kind: 'trash', days: 7, updated_by: ADMIN }
    ])
  })

  it('moves the backups\' settings into one row', async () => {
    expect(await before.query(`select id, cron, keep_daily, keep_weekly, keep_monthly, updated_by from backup_settings`)).toEqual([
      { id: true, cron: '0 4 * * *', keep_daily: 10, keep_weekly: 0, keep_monthly: 6, updated_by: ADMIN }
    ])
  })

  it('leaves only the providers\' rows and the secrets-rotation mark in provider_settings', async () => {
    expect(await before.query(`select name, settings, secrets from provider_settings order by name`)).toEqual([
      { name: 'email', settings: { driver: 'smtp' }, secrets: { smtpPassword: 'sealed' } },
      { name: 'secrets-rotation', settings: { keyId: 'k2' }, secrets: {} }
    ])
  })

  it('keeps past audit entries as they were', async () => {
    expect(await before.query(`select target_type, target_id from audit_log order by target_id`)).toEqual([
      { target_type: 'provider', target_id: 'alerts' },
      { target_type: 'provider', target_id: 'retention' }
    ])
  })

  it('keeps no backup settings that no longer fit, so the environment\'s values hold', async () => {
    const other = await databaseBefore('0063_settings_rows_move_to_their_owners')
    try {
      await other.query(`insert into provider_settings (name, settings) values ('backups', '{"cron": "0 4 * * *", "keep": {"daily": 0, "weekly": 1, "monthly": 1}}')`)
      await other.migrate()
      expect(await other.query(`select * from backup_settings`)).toEqual([])
      expect(await other.query(`select name from provider_settings`)).toEqual([])
    } finally {
      await other.drop()
    }
  })
})
